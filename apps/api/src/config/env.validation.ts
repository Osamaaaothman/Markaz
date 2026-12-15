import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { IsIn, IsOptional, IsString, MinLength, validateSync } from "class-validator";

// docs/12-OPS-AND-DEPLOYMENT.md §9: "the process fails fast with a clear message if
// a required variable is missing — never on the first request that needs it."
class EnvSchema {
  @IsIn(["development", "test", "production"])
  NODE_ENV!: string;

  @IsString()
  @MinLength(1)
  DATABASE_URL!: string;

  @IsString()
  @MinLength(1)
  REDIS_URL!: string;

  @IsString()
  @MinLength(32, { message: "JWT_ACCESS_SECRET must be at least 32 characters" })
  JWT_ACCESS_SECRET!: string;

  @IsOptional()
  @IsString()
  ACTIVATION_SERVICE_URL?: string;

  @IsOptional()
  @IsString()
  LICENSE_MASTER_KEY?: string;

  // ZATCA_KEY_ENCRYPTION_KEY is deliberately NOT validated here: compliance.module.ts builds the
  // OnboardingService lazily, so the API boots and every read-only compliance route works even
  // before that key is configured — only onboarding/signing routes need it, and they fail with a
  // clear 503 (ENCRYPTION_KEY_MISSING) rather than the whole process refusing to start.
  @IsOptional()
  @IsIn(["sandbox", "simulation", "production"])
  ZATCA_ENVIRONMENT?: string;
}

// Add-on settings are optional, but a wrong one stops the start instead of failing later.
export function addonEnvErrors(env: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const key = env.INTEGRATIONS_KEY_ENCRYPTION_KEY;
  if (typeof key === "string" && key !== "" && Buffer.from(key, "base64").length !== 32) {
    errors.push("INTEGRATIONS_KEY_ENCRYPTION_KEY must be 32 bytes, base64");
  }
  if (env.NODE_ENV === "production") {
    for (const name of ["LICENSE_DEV_ADDONS", "LICENSE_DEV_PUBLIC_KEY", "ADDONS_FAKE"]) {
      if (env[name]) errors.push(`${name} is not allowed in production`);
    }
  }
  return errors;
}

export function validateEnv(env: Record<string, unknown>): void {
  const instance = plainToInstance(EnvSchema, env, { excludeExtraneousValues: false });
  const errors = validateSync(instance, { skipMissingProperties: false });

  const problems = [...errors.map((e) => Object.values(e.constraints ?? {}).join(", ")), ...addonEnvErrors(env)];
  if (problems.length > 0) {
    const messages = problems.join("; ");
    // No logger exists yet at this point in bootstrap — console is the right tool.
    console.error(`Invalid environment configuration: ${messages}`);
    process.exit(1);
  }
}
