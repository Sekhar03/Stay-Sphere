import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { Role } from "@/lib/constants";
import { cookies } from "next/headers";

// Lazy getter — evaluated per call, not at module load, so Next.js static
// analysis never throws during `next build` even when JWT_SECRET is absent.
export function getJwtSecret(): string {
  const secret =
    process.env.JWT_SECRET ||
    process.env.COOKIE_SECRET ||
    process.env.NEXTAUTH_SECRET;
  if (!secret || secret.trim().length === 0) {
    if (process.env.NODE_ENV === "production") {
      throw Object.assign(
        new Error("FATAL: JWT_SECRET environment variable is missing in production."),
        { code: "MISSING_JWT_SECRET" }
      );
    }
    return "staysphere_dev_fallback_secret_key_32chars_min";
  }
  return secret;
}

export const TOKEN_COOKIE_NAME = "staysphere_token";

export interface JWTPayload {
  userId: string;
  email: string;
  name: string;
  role: Role;
  ownerId?: string;
  propertyId?: string;
  staffRole?: string;
  permissions?: string[];
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(12);
  return bcrypt.hash(password, salt);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  if (!password || !hash || typeof password !== "string" || typeof hash !== "string") {
    return false;
  }
  return bcrypt.compare(password, hash);
}

export function signToken(payload: JWTPayload, expiresIn: string | number = "7d"): string {
  return jwt.sign(payload, getJwtSecret(), {
    algorithm: "HS256",
    expiresIn: expiresIn as jwt.SignOptions["expiresIn"],
  });
}

export function verifyToken(token: string): JWTPayload | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ["HS256"],
    });
    if (!decoded || typeof decoded !== "object") return null;
    const p = decoded as JWTPayload;
    if (!p.userId || !p.role) return null;
    return p;
  } catch {
    return null;
  }
}

export async function getServerSession(): Promise<JWTPayload | null> {
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(TOKEN_COOKIE_NAME)?.value;
    if (!token) return null;
    return verifyToken(token);
  } catch {
    return null;
  }
}
