import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  type HttpException,
} from "@nestjs/common";
import { AddonError, type AddonErrorCode } from "@erp/core";

const STATUS: Record<AddonErrorCode, new (body: object) => HttpException> = {
  ADDON_UNKNOWN: NotFoundException,
  ADDON_NOT_ENTITLED: ForbiddenException,
  ADDON_READ_ONLY: ForbiddenException,
  CONNECTION_NOT_FOUND: NotFoundException,
  CONNECTION_EXISTS: ConflictException,
  CONNECTION_DISCONNECTED: ConflictException,
  INVALID_FIELDS: UnprocessableEntityException,
  KEY_ENVIRONMENT_MISMATCH: UnprocessableEntityException,
  DATA_SHARING_NOT_ACCEPTED: BadRequestException,
  ENCRYPTION_KEY_MISSING: ServiceUnavailableException,
  SECRETS_UNREADABLE: ConflictException,
  VERSION_CONFLICT: ConflictException,
  GO_LIVE_BLOCKED: ConflictException,
  LICENSE_INVALID: UnprocessableEntityException,
  LINK_CONFLICT: ConflictException,
};

export async function mapAddonErrors<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof AddonError) throw new STATUS[error.code]({ code: error.code, message: error.message });
    throw error;
  }
}
