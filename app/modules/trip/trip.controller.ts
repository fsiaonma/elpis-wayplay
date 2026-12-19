import { Body, Controller, Get, Post, Query, Res } from '@nestjs/common';
import { BaseController } from '@fsiaonma/elpis/nest';
import type { Response } from 'express';
import type { TripDay, WeatherType } from '../../contracts/trip.types';
import { TripEngineService } from './trip.engine';
import { MapProviderService } from './map.provider';
import { TripRepository } from './trip.repository';
import { TripOrchestratorService, TripPlanError } from './trip.orchestrator';

@Controller('api/trip')
export class TripController extends BaseController {
  constructor(
    private readonly orchestrator: TripOrchestratorService,
    private readonly engine: TripEngineService,
    private readonly mapProvider: MapProviderService,
    private readonly repo: TripRepository,
  ) {
    super();
  }

  @Get('config')
  getConfig() {
    return this.success(this.mapProvider.getClientConfig());
  }

  @Get('presets')
  getPresets() {
    return this.success(this.mapProvider.getPresets());
  }

  @Get('detail')
  getDetail(@Query('id') id: string) {
    if (!id) return this.fail('missing trip id', 400);
    const plan = this.repo.findById(id);
    if (!plan) return this.fail('trip not found', 404);
    return this.success(plan);
  }

  @Post('generate/stream')
  async generateStream(
    @Body() body: { prompt?: string; mode?: 'auto' | 'demo'; previousSpots?: string[]; budget?: number },
    @Res() res: Response,
  ) {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof (res as unknown as { flushHeaders?: () => void }).flushHeaders === 'function') {
      (res as unknown as { flushHeaders: () => void }).flushHeaders();
    }

    const emit = (event: string, data: unknown) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await this.orchestrator.generateStream((body?.prompt || '').trim(), emit, {
        mode: body?.mode || 'auto',
        previousSpots: Array.isArray(body?.previousSpots)
          ? body.previousSpots.filter((x): x is string => typeof x === 'string').slice(0, 30)
          : [],
        budgetOverride: typeof body?.budget === 'number' && body.budget >= 50 ? body.budget : undefined,
      });
    } catch (err) {
      if (err instanceof TripPlanError) {
        emit('error', { code: 400, message: err.message });
      } else {
        console.error('[wayplay] 生成行程出错：', err);
        emit('error', { code: 500, message: '生成行程时出了内部错误，请重试。' });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  }

  @Post('replan-weather')
  async replanWeather(
    @Body() body: { id: string; dayIndex: number; weather: WeatherType },
  ) {
    const plan = this.repo.findById(body?.id);
    if (!plan) return this.fail('trip not found', 404);
    const dayIndex = Number(body?.dayIndex) || 1;
    const weather: WeatherType = body?.weather === 'rain' ? 'rain' : 'sunny';

    const pool = await this.mapProvider.buildActionPool(plan);
    const result = this.engine.replanWeather(plan, dayIndex, weather, pool);
    result.plan.poiPool = pool;
    this.repo.save(result.plan);
    return this.success(result);
  }

  @Post('recalc')
  async recalc(
    @Body()
    body: {
      id: string;
      days?: TripDay[];
      budget?: number;
      tightenBudget?: boolean;
    },
  ) {
    const existing = this.repo.findById(body?.id);
    if (!existing) return this.fail('trip not found', 404);

    const budgetGiven = typeof body?.budget === 'number' && body.budget >= 50;
    const next = {
      ...existing,
      constraints: {
        ...existing.constraints,
        budget: budgetGiven ? Math.round(body.budget as number) : existing.constraints.budget,
        budgetSpecified: budgetGiven ? true : existing.constraints.budgetSpecified,
      },
      days: Array.isArray(body?.days) ? body.days : existing.days,
    };

    let actions: string[] = [];
    let savedCost = 0;
    let updated = this.engine.recalcPlan(next);

    if (body?.tightenBudget) {
      const pool = await this.mapProvider.buildActionPool(updated);
      const tight = this.engine.tightenBudget(updated, pool);
      updated = tight.plan;
      updated.poiPool = pool;
      actions = tight.actions;
      savedCost = tight.savedCost;
    }

    this.repo.save(updated);
    return this.success({ plan: updated, actions, savedCost });
  }
}
