import { Injectable } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import type { TripPlan } from '../../contracts/trip.types';

@Injectable()
export class TripRepository {
  private readonly dir = path.resolve(process.cwd(), 'data', 'trips');
  private readonly memory = new Map<string, TripPlan>();

  constructor() {
    if (!fs.existsSync(this.dir)) {
      fs.mkdirSync(this.dir, { recursive: true });
    }
  }

  private filePath(id: string): string {
    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(this.dir, `${safeId}.json`);
  }

  save(plan: TripPlan): TripPlan {
    this.memory.set(plan.id, plan);
    try {
      fs.writeFileSync(this.filePath(plan.id), JSON.stringify(plan, null, 2), 'utf8');
    } catch {
      // Keep memory copy if disk write fails
    }
    return plan;
  }

  findById(id: string): TripPlan | undefined {
    const cached = this.memory.get(id);
    if (cached) return cached;
    const fp = this.filePath(id);
    if (!fs.existsSync(fp)) return undefined;
    try {
      const raw = fs.readFileSync(fp, 'utf8');
      const plan = JSON.parse(raw) as TripPlan;
      this.memory.set(id, plan);
      return plan;
    } catch {
      return undefined;
    }
  }
}
