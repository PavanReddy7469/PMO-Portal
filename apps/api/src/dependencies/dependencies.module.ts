import { Module } from '@nestjs/common';
import { DependenciesService } from './dependencies.service';
import { DependenciesController } from './dependencies.controller';
import { ProjectsModule } from '../projects/projects.module';

@Module({
  imports: [ProjectsModule],
  providers: [DependenciesService],
  controllers: [DependenciesController],
  exports: [DependenciesService],
})
export class DependenciesModule {}
