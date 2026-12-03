import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { DataSource, Repository } from "typeorm";

import { AuditService, type AuditContext } from "../../audit/audit.service.js";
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
    context: AuditContext,
  ): Promise<AdminGovernorateView> {
    return this.dataSource.transaction(async (manager) => {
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
        ...context,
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
