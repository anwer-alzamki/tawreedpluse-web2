import { Module } from '@nestjs/common';
import { AdminFaceModelsController, BeautyStudioController } from './beauty-studio.controller';
import { FaceModelsService } from './face-models.service';

@Module({
  controllers: [AdminFaceModelsController, BeautyStudioController],
  providers: [FaceModelsService],
})
export class BeautyStudioModule {}
