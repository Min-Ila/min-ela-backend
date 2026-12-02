import { HttpStatus, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";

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
  ): Promise<AdminGovernorateView> {
    const governorate = await this.governorateRepository.findOne({
      where: { id },
    });

    if (!governorate) {
      throw new BusinessException(
        "GOVERNORATE_NOT_FOUND",
        "Governorate not found",
        HttpStatus.NOT_FOUND,
      );
    }

    // Explicit state, never a toggle: repeating the same request is a no-op.
    if (governorate.isActive === dto.isActive) {
      return AdminGovernorateView.from(governorate);
    }

    governorate.isActive = dto.isActive;

    return AdminGovernorateView.from(
      await this.governorateRepository.save(governorate),
    );
  }
}
