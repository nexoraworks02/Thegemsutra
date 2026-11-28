/**
 * Loopback gating shared by the local-only routes (demo catalog, client catalog).
 * A request passes only if BOTH the TCP peer is a loopback address AND the Host header names a
 * loopback host. The Host header alone can be forged by any client that reaches the port.
 */
import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

export const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

export const isLoopbackAddress = (a: string | undefined) =>
  !!a && (a === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(a) || /^::ffff:127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/i.test(a));

/** Real socket peer address (undefined when unavailable, e.g. in-process test requests). */
export const socketPeer = (c: Context): string | undefined => {
  try {
    return getConnInfo(c).remote.address;
  } catch {
    return undefined;
  }
};

export type PeerFn = (c: Context) => string | undefined;

export function isLoopbackRequest(c: Context, peer: PeerFn = socketPeer): boolean {
  let host = "";
  try {
    host = new URL(c.req.url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return LOOPBACK_HOSTS.has(host) && isLoopbackAddress(peer(c));
}
