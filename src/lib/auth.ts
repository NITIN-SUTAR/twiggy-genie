import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { User } from "@prisma/client";
import { prisma } from "@/lib/db";

const scryptAsync = promisify<string, string, number, Buffer>(scrypt);
const KEY_LENGTH = 64;

export async function getUserFromRequest(req: Request): Promise<User | null> {
  const token = req.headers.get("authorization")?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  return token ? prisma.user.findUnique({ where: { token } }) : null;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await scryptAsync(password, salt, KEY_LENGTH)).toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(":");
  return timingSafeEqual(await scryptAsync(password, salt, KEY_LENGTH), Buffer.from(hash, "hex"));
}

/** User profile without the password hash and token. */
export function toPublicUser(user: User) {
  const { id, email, name, diet, allergens, city, budget, address, createdAt } = user;
  return { id, email, name, diet, allergens, city, budget, address, createdAt };
}
