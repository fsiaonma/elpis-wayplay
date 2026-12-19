import { Module } from '@nestjs/common';
import { TripController } from './trip.controller';
import { TripEngineService } from './trip.engine';
import { MapProviderService } from './map.provider';
import { TripRepository } from './trip.repository';
import { TripOrchestratorService } from './trip.orchestrator';

@Module({
  controllers: [TripController],
  providers: [TripEngineService, MapProviderService, TripRepository, TripOrchestratorService],
  exports: [TripEngineService, MapProviderService, TripRepository],
})
export class TripModule {}
