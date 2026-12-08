import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Matches, MaxLength } from "class-validator";

const INBOUND_MODES = ["WEBHOOK_AND_POLLING", "POLLING_ONLY"] as const;
const ENVIRONMENTS = ["SANDBOX", "PRODUCTION"] as const;

export class InstallLicenseDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(20_000)
  document!: string;
}

export class CreateAddonConnectionDto {
  @IsString()
  @Matches(/^[a-z0-9-]{1,40}$/)
  addonKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  label?: string;

  // Field names and values are validated against the add-on's manifest.
  @IsObject()
  config!: Record<string, unknown>;

  @IsObject()
  secrets!: Record<string, string>;

  @IsOptional()
  @IsIn(INBOUND_MODES)
  inboundMode?: (typeof INBOUND_MODES)[number];

  @IsBoolean()
  acceptDataSharing!: boolean;
}

export class UpdateAddonConnectionDto {
  @IsObject()
  config!: Record<string, unknown>;

  @IsIn(INBOUND_MODES)
  inboundMode!: (typeof INBOUND_MODES)[number];

  @IsInt()
  version!: number;
}

export class EnvironmentDto {
  @IsIn(ENVIRONMENTS)
  environment!: (typeof ENVIRONMENTS)[number];
}

export class SetSecretsDto extends EnvironmentDto {
  @IsObject()
  secrets!: Record<string, string>;
}

export class ManualCheckDto {
  @IsString()
  @MaxLength(60)
  key!: string;

  @IsBoolean()
  confirmed!: boolean;
}
