import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class SetHomeroomGroupDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  group?: string | null;
}

export class SetHomeroomGroupsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  studentProfileIds!: string[];

  @IsOptional()
  @IsString()
  @MaxLength(40)
  group?: string | null;
}

export class SetHomeroomGroupLeaderDto {
  @IsBoolean()
  leader!: boolean;
}

export class HomeroomGroupNameDto {
  @IsString()
  @MaxLength(40)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  nextName?: string;
}
