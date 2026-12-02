import { Module } from '@nestjs/common';
import { ClubScopeService } from '../clubs/club-scope.service';
import { AgentEnrollController } from './agent-enroll.controller';
import { EnrollmentController } from './enrollment.controller';
import { EnrollmentService } from './enrollment.service';

/** Kompyuterni ulash (token / ekrandagi kod), LAN skaneri. LanService — SessionsModule'da (gateway). */
@Module({
  controllers: [AgentEnrollController, EnrollmentController],
  providers: [EnrollmentService, ClubScopeService],
})
export class EnrollmentModule {}
