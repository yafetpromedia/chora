import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

export class GradePromotionMappingDto {
  @IsString()
  fromGradeId!: string;

  @IsOptional()
  @IsString()
  toGradeId?: string | null;
}

export class StudentSectionPlacementDto {
  @IsString()
  studentProfileId!: string;

  @IsOptional()
  @IsString()
  sectionId?: string | null;
}

export class ExecutePromotionDto {
  @IsString()
  fromYearId!: string;

  @IsString()
  toYearId!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => GradePromotionMappingDto)
  mappings!: GradePromotionMappingDto[];

  @IsOptional()
  @IsBoolean()
  setToYearCurrent?: boolean;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => StudentSectionPlacementDto)
  placements?: StudentSectionPlacementDto[];
}

export class RegisterReturningStudentDto {
  @IsString()
  studentProfileId!: string;

  @IsString()
  academicYearId!: string;
}

export class LeaveStudentDto {
  @IsString()
  studentProfileId!: string;
}
