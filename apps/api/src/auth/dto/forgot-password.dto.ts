import { IsString, MinLength } from 'class-validator';

export class ForgotPasswordDto {
  @IsString()
  @MinLength(4)
  schoolCode!: string;

  @IsString()
  @MinLength(3)
  username!: string;
}
