// AES-256-GCM for add-on credentials and stored webhook bodies (docs/09-SECURITY-RULES.md §5), the same
// construction as the ZATCA and bot key stores plus authenticated context, so a ciphertext moved to
// another row or environment does not open. Layout: [version 1][12 IV][ciphertext][16 tag].
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AddonError } from "./addon-error.js";

const VERSION = 1;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

export const INTEGRATIONS_KEY_ENV = "INTEGRATIONS_KEY_ENCRYPTION_KEY";

export class SecretVault {
  // Read on every use so a rotated key needs only a restart, and is never kept on an object.
  constructor(private readonly readKey: () => string | undefined = () => process.env[INTEGRATIONS_KEY_ENV]) {}

  private key(): Buffer {
    const value = this.readKey();
    const key = value ? Buffer.from(value, "base64") : null;
    if (key?.length !== 32) throw new AddonError("ENCRYPTION_KEY_MISSING", `${INTEGRATIONS_KEY_ENV} must be 32 bytes, base64`);
    return key;
  }

  seal(plaintext: string, context: string): Uint8Array<ArrayBuffer> {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv("aes-256-gcm", this.key(), iv);
    cipher.setAAD(Buffer.from(context, "utf8"));
    const body = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return new Uint8Array(Buffer.concat([Buffer.from([VERSION]), iv, body, cipher.getAuthTag()]));
  }

  open(packed: Uint8Array, context: string): string {
    const key = this.key();
    const buffer = Buffer.from(packed);
    if (buffer.length < 1 + IV_LENGTH + TAG_LENGTH || buffer[0] !== VERSION) {
      throw new AddonError("SECRETS_UNREADABLE", "stored value is not readable");
    }
    try {
      const decipher = createDecipheriv("aes-256-gcm", key, buffer.subarray(1, 1 + IV_LENGTH));
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(buffer.subarray(buffer.length - TAG_LENGTH));
      return Buffer.concat([decipher.update(buffer.subarray(1 + IV_LENGTH, buffer.length - TAG_LENGTH)), decipher.final()]).toString("utf8");
    } catch {
      throw new AddonError("SECRETS_UNREADABLE", "wrong encryption key, or the value was changed");
    }
  }
}
