import * as NodeDgram from "node:dgram";
import * as NodeOS from "node:os";
import { type EnvironmentId, PeerLinkError, type PeerWakeConfig } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as RcMap from "effect/RcMap";

export const wakeError = (message: string) => new PeerLinkError({ reason: "wake_failed", message });

export function canonicalMac(input: string): string | undefined {
  if (!/^(?:[\da-f]{2}([:-])(?:[\da-f]{2}\1){4}[\da-f]{2}|[\da-f]{12})$/iu.test(input)) return;
  const bytes = Buffer.from(input.replaceAll(/[:-]/gu, ""), "hex");
  if ((bytes[0]! & 1) !== 0 || bytes.every((byte) => byte === 0)) return;
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(":");
}

function magicPacket(mac: string) {
  const hardware = Buffer.from(mac.replaceAll(":", ""), "hex");
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => hardware)]);
}

export function wakeNetworks(interfaces = NodeOS.networkInterfaces()) {
  return Object.entries(interfaces).flatMap(([name, addresses]) =>
    (addresses ?? []).flatMap(({ family, internal, address, netmask, cidr }) => {
      if (
        family !== "IPv4" ||
        internal ||
        !cidr ||
        /^(?:utun|tun|tap|tailscale|docker|veth|wg)\d*$/iu.test(name)
      )
        return [];
      // Only offer private LAN subnets. Exclude shared VPN space and link-local routes.
      const [a, b] = address.split(".").map(Number);
      const minPrefix =
        a === 10 ? 8 : a === 172 && b! >= 16 && b! <= 31 ? 12 : a === 192 && b === 168 ? 16 : 32;
      const prefix = Number(cidr.split("/")[1]);
      if (!(prefix >= minPrefix && prefix <= 30)) return [];
      const mask = netmask.split(".").map(Number);
      const broadcast = address
        .split(".")
        .map((octet, i) => Number(octet) | (255 ^ mask[i]!))
        .join(".");
      return [{ network: name + " · " + cidr, address, broadcast }];
    }),
  );
}

type Network = ReturnType<typeof wakeNetworks>[number];

const sendPacket = (network: Network, packet: Buffer) =>
  Effect.acquireUseRelease(
    Effect.sync(() => NodeDgram.createSocket("udp4")),
    (socket) =>
      Effect.callback<void, PeerLinkError>((resume) => {
        const fail = () =>
          resume(
            Effect.fail(wakeError("Cannot send Wake-on-LAN. Check this machine’s network access.")),
          );
        socket.on("error", fail);
        socket.bind(0, network.address, () => {
          try {
            socket.setBroadcast(true);
            socket.send(packet, 9, network.broadcast, (error) =>
              error ? fail() : resume(Effect.void),
            );
          } catch {
            fail();
          }
        });
      }),
    (socket) => Effect.sync(() => socket.close()),
  );

export const NetworkAdapter = Context.Reference<{
  networks: () => readonly Network[];
  send: typeof sendPacket;
}>("t3/peer/WakeOnLan/NetworkAdapter", {
  defaultValue: () => ({ networks: wakeNetworks, send: sendPacket }),
});

interface WakeKey {
  readonly environmentId: EnvironmentId;
  readonly version: string;
}

export interface WakeTarget {
  readonly environmentId: EnvironmentId;
  readonly config: PeerWakeConfig;
  readonly checkCurrent: Effect.Effect<void, PeerLinkError>;
  readonly answers: Effect.Effect<boolean, PeerLinkError>;
}

/** All callers wait for a single burst. Releasing the last waiter interrupts the probe loop. */
export const makeWakeSender = Effect.fn("WakeOnLan.make")(function* (
  load: (key: WakeKey) => Effect.Effect<WakeTarget, PeerLinkError>,
) {
  const adapter = yield* NetworkAdapter;
  const sent = new Map<EnvironmentId, number>();
  const perform = Effect.fn("WakeOnLan.perform")(function* (target: WakeTarget) {
    if (yield* target.answers) return;
    const mac = canonicalMac(target.config.mac);
    if (!mac) return yield* wakeError("Enter a valid Ethernet MAC address.");
    const packet = magicPacket(mac);
    for (let attempt = 0; ; attempt++) {
      yield* target.checkCurrent;
      if (attempt < 2) {
        const network = adapter.networks().find((item) => item.network === target.config.network);
        if (!network)
          return yield* wakeError(
            "The saved LAN is unavailable. Check the sending machine’s network.",
          );
        if (attempt === 0) {
          const now = yield* Clock.currentTimeMillis;
          if (now - (sent.get(target.environmentId) ?? -Infinity) < 10_000) {
            return yield* wakeError("A wake packet was just sent. Try again in a few seconds.");
          }
          sent.set(target.environmentId, now);
        }
        yield* adapter.send(network, packet);
      }
      yield* Effect.sleep("1 second");
      yield* target.checkCurrent;
      if (yield* target.answers) return;
    }
  });
  const active = yield* RcMap.make({
    lookup: (key: WakeKey) =>
      Effect.forkScoped(
        load(key).pipe(
          Effect.flatMap(perform),
          Effect.timeoutOrElse({
            duration: "40 seconds",
            orElse: () =>
              Effect.fail(
                wakeError(
                  "No response from T3 Code. Check Ethernet, wake settings and the background service, then retry.",
                ),
              ),
          }),
        ),
      ),
  });
  return {
    wake: (key: WakeKey) => RcMap.get(active, key).pipe(Effect.flatMap(Fiber.join), Effect.scoped),
    forget: (id: EnvironmentId) => sent.delete(id),
  };
});
