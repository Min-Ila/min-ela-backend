import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";

import { userAuditContext } from "../../audit/audit-event.js";
import { AuditService } from "../../audit/audit.service.js";
import { PermissionRegistry as P } from "../../permissions/permission-registry.js";
import {
  GeographyAccessService,
  type GeographyMutationContext,
} from "./geography-access.service.js";
import { BusinessException } from "../../common/exceptions/business.exception.js";
import { AdminGovernorateView } from "../dto/admin-governorate-view.dto.js";
import { UpdateGovernorateStatusDto } from "../dto/update-governorate-status.dto.js";
import { Governorate } from "../entities/governorate.entity.js";
import { GovernorateView } from "../dto/governorate-view.dto.js";

@Injectable()
export class GovernoratesService {
  constructor(
    @InjectRepository(Governorate)
    private readonly governorateRepository: Repository<Governorate>,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly access: GeographyAccessService,
  ) {}

  async findAll(): Promise<GovernorateView[]> {
    const governorates = await this.governorateRepository.find({
      order: { id: "ASC" },
    });

    // Return all governorates, including inactive ones.
    // The customer does not see any coverage status.
    return governorates.map(({ id, name, code }) => ({
      id,
      name,
      code,
    }));
  }

  async findAllForAdmin(): Promise<AdminGovernorateView[]> {
    const governorates = await this.governorateRepository.find({
      order: { id: "ASC" },
    });

    return governorates.map((governorate) =>
      AdminGovernorateView.from(governorate),
    );
  }

  async changeStatus(
    id: number,
    dto: UpdateGovernorateStatusDto,
    context: GeographyMutationContext,
  ): Promise<AdminGovernorateView> {
    return this.dataSource.transaction("READ COMMITTED", async (manager) => {
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        P.GOVERNORATES_UPDATE.code,
      );
      const repository = manager.getRepository(Governorate);
      const governorate = await repository.findOne({
        where: { id },
        lock: { mode: "pessimistic_write" },
      });

      if (!governorate) {
        throw new BusinessException(
          "GOVERNORATE_NOT_FOUND",
          "Governorate not found",
          HttpStatus.NOT_FOUND,
        );
      }

      if (governorate.isActive === dto.isActive) {
        return AdminGovernorateView.from(governorate);
      }

      const beforeValue = { isActive: governorate.isActive };
      governorate.isActive = dto.isActive;
      const saved = await repository.save(governorate);

      await this.audit.append(manager, {
        ...userAuditContext(actorId, context.request),
        eventCategory: "BUSINESS",
        action: "GOVERNORATE_STATUS_CHANGED",
        entityType: "governorate",
        entityId: String(saved.id),
        beforeValue,
        afterValue: { isActive: saved.isActive },
      });

      return AdminGovernorateView.from(saved);
    });
  }
}
