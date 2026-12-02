import type { HubLobbyAddress, HubLobbyServer } from "../hub/api";
import { matchHubLobbyServer } from "../hub/lobbyServers";
import { normaliseHostPort } from "./address";
import { BUILTIN_SERVERS, type LobbyServer } from "./config";

/*
 * Servers the hub lists that the player has not added (issue #5582), and how one
 * becomes a custom server.
 */

/**
 * How much Coilbox likes each protocol when a hub server lists addresses for
 * more than one, lowest first. TASServer is what Coilbox supports best. Tachyon
 * is last because its support is incomplete (see `TACHYON_NOTICE` in `config`),
 * so Beyond All Reason, which lists both, is added on its TASServer port.
 */
const PROTOCOL_ORDER = ["tasserver", "zerok", "tachyon"];

/**
 * The protocol of an address, or null when it is one Coilbox does not speak. An
 * address with no protocol is read as `tasserver`, as a saved server with none is.
 */
function protocolOf(address: HubLobbyAddress): string | null {
  const protocol = address.protocol ?? "tasserver";
  return PROTOCOL_ORDER.includes(protocol) ? protocol : null;
}

const usesTls = (address: HubLobbyAddress) =>
  address.tls === "stls" || address.tls === "direct";

/**
 * The address to add a hub server by. Pure.
 *
 * Addresses for a protocol Coilbox does not speak, or with a host or port that is
 * not an address, are skipped. Of the rest, the
 * protocol it supports best comes first, then one with its protocol stated over
 * one with none, then one that does not need a self-signed certificate (the
 * player is asked before a new server accepts one, #5584), then an encrypted one over a plain one. A tie
 * goes to the one the hub lists first. Null when nothing is left.
 */
export function chooseHubAddress(
  server: Pick<HubLobbyServer, "addresses">,
): HubLobbyAddress | null {
  const usable = server.addresses.flatMap((address) => {
    const protocol = protocolOf(address);
    // A host or port the custom server form would refuse is not offered.
    if (!protocol || !normaliseHostPort(address.host, address.port)) return [];
    return [{ address, protocol }];
  });
  const key = ({ address, protocol }: (typeof usable)[number]): number[] => [
    PROTOCOL_ORDER.indexOf(protocol),
    address.protocol === null ? 1 : 0,
    address.selfSigned ? 1 : 0,
    usesTls(address) ? 0 : 1,
  ];
  const sorted = [...usable].sort((a, b) => {
    const [ka, kb] = [key(a), key(b)];
    for (let i = 0; i < ka.length; i++) {
      if (ka[i] !== kb[i]) return ka[i] - kb[i];
    }
    return 0;
  });
  return sorted[0]?.address ?? null;
}

/**
 * Whether adding this hub server by {@link chooseHubAddress} means accepting a
 * self-signed certificate. A plain address has no certificate to accept. Pure.
 */
export function hubServerNeedsSelfSigned(
  server: Pick<HubLobbyServer, "addresses">,
): boolean {
  const address = chooseHubAddress(server);
  return address?.selfSigned === true && usesTls(address);
}

/**
 * A hub server as a custom server, connecting by {@link chooseHubAddress}, or
 * null when it has no address Coilbox can use. Pure.
 *
 * An address with no `tls` is plain, which is what a new custom server starts
 * as. `allowSelfSigned` is false, even for an address the hub marks self-signed.
 * The caller sets it after asking the player, when
 * {@link hubServerNeedsSelfSigned} says to.
 */
export function hubServerToLobbyServer(
  server: HubLobbyServer,
  id: string,
): LobbyServer | null {
  const address = chooseHubAddress(server);
  if (!address) return null;
  const protocol = protocolOf(address);
  const tls = usesTls(address);
  const added: LobbyServer = {
    id,
    name: server.name.trim() || address.host,
    host: address.host,
    port: address.port,
    tls,
    allowSelfSigned: false,
  };
  if (tls && protocol === "tasserver") {
    added.tlsStyle = address.tls === "direct" ? "direct" : "stls";
  }
  if (protocol === "tachyon" || protocol === "zerok") added.protocol = protocol;
  return added;
}

/**
 * The hub's servers the player can add: ones with an address Coilbox can use,
 * and that none of the built-in servers or `catalog` already reaches by any of
 * the hub entry's addresses. Built-ins count even when a profile hides them,
 * the way the hub's names and icons treat them, and replacing them is not what
 * this list is for. In the hub's order. Null in, empty out. Pure.
 */
export function discoverableHubServers(
  hubServers: readonly HubLobbyServer[] | null,
  catalog: readonly LobbyServer[],
): HubLobbyServer[] {
  if (!hubServers) return [];
  const known = [...BUILTIN_SERVERS, ...catalog];
  return hubServers.filter(
    (hub) =>
      chooseHubAddress(hub) != null &&
      !known.some((s) => matchHubLobbyServer([hub], s) != null),
  );
}
