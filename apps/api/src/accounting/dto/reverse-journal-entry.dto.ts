import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

export class ReverseJournalEntryDto {
  @IsString()
  @MinLength(3)
  reason!: string;

  // See PostJournalEntryDto.controlOverrideReason.
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  controlOverrideReason?: string;
}
