import { createHash } from "crypto";
import type { NextRequest } from "next/server";

const IPV4_RE = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function isValidIp(value: string): boolean {
  if (!value || value.length > 45) return false;
  if (IPV4_RE.test(value)) return true;
  if (!value.includes(":") || value.includes(":::")) return false;
  if (/^:[^:]/.test(value) || /[^:]:$/.test(value)) return false;
  const doubleColonParts = value.split("::");
  if (doubleColonParts.length > 2) return false;
  const hasCompression = doubleColonParts.length === 2;
  if (value.includes(".")) {
    const lastColon = value.lastIndexOf(":");
    const ipv4Part = value.slice(lastColon + 1);
    if (!IPV4_RE.test(ipv4Part)) return false;
    const prefix = value.slice(0, lastColon);
    const groups = prefix.split(":").filter((g) => g.length > 0);
    if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
    return hasCompression ? groups.length <= 5 : groups.length === 6;
  }
  const rawGroups = value.split(":");
  const groups = rawGroups.filter((g) => g.length > 0);
  if (!groups.every((g) => /^[0-9a-fA-F]{1,4}$/.test(g))) return false;
  return hasCompression ? groups.length <= 7 : rawGroups.length === 8 && groups.length === 8;
}

function validCandidate(raw: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return isValidIp(trimmed) ? trimmed : "";
}

export function getClientIp(request: Request | NextRequest): string {
  // Cloudflare is authoritative when behind Workers/OpenNext — must come
  // first, otherwise the rate-limit key collapses to a proxy IP.
  const cfIp = validCandidate(request.headers.get("cf-connecting-ip"));
  if (cfIp) return cfIp;
  const trueClient = validCandidate(request.headers.get("true-client-ip"));
  if (trueClient) return trueClient;
  const realIp = validCandidate(request.headers.get("x-real-ip"));
  if (realIp) return realIp;
  const vercelIp = request.headers.get("x-vercel-forwarded-for");
  if (vercelIp) {
    const first = validCandidate(vercelIp.split(",")[0] ?? "");
    if (first) return first;
  }
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    // Left-most entry is the original client; right-most is the last proxy.
    const parts = forwarded.split(",").map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (isValidIp(part)) return part;
    }
  }
  return "";
}

let warnedNoSalt = false;

function getIpHashSalt(): string {
  const salt = process.env.IP_HASH_SALT;
  if (salt) return salt;
  // Logged, not thrown: a missing variable must not take every sign-in down.
  if (process.env.NODE_ENV === "production" && !warnedNoSalt) {
    warnedNoSalt = true;
    console.error("IP_HASH_SALT is not set: IP and email hashes use the public default salt.");
  }
  return "disband-ip-salt";
}

export function hashIp(ip: string): string {
  const salt = getIpHashSalt();
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex");
}

export function hashValue(value: string, scope: string): string {
  const salt = getIpHashSalt();
  return createHash("sha256").update(`${salt}:${scope}:${value.toLowerCase().trim()}`).digest("hex");
}
