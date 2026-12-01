/**
 * The two ways an IPv6 host is written, and which one each use wants (issues
 * #3407 and #3420).
 *
 * Brackets are for showing an address and for a `host:port` string, where they
 * are the only way to tell the last group of the address from the port. A dial
 * takes the host and the port as two values and wants no brackets: Rust's
 * `TcpStream::connect((host, port))` looks `[::1]` up as a name. A URL is the
 * other way round, so a Tachyon server's host stays in brackets.
 *
 * This only changes how a host is written. What counts as a host, and whether
 * two spellings are one server, is decided in `address.ts`.
 */

/** A host as the dial takes it: an IPv6 address without its brackets. Pure. */
export function dialHost(host: string): string {
  const inside = /^\[(.*)\]$/.exec(host);
  return inside ? inside[1] : host;
}

/** A host as a URL or `host:port` string takes it: an IPv6 address in brackets. Pure. */
export function bracketedHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/**
 * The `host:port` half of a connection key (`username@host:port`), with an IPv6
 * host in brackets whichever way the key was built. Pure.
 *
 * A key is built from the host as it was saved or typed, so a bare `::1` gives
 * `me@::1:8200`, where the port cannot be told from the address's last group
 * by the first colon but can by the last one, since a port has no colon in it.
 */
export function addressOfKey(serverKey: string): string {
  // A name can hold an `@` (an email address typed as one) and a host cannot,
  // so the address is what follows the last one.
  const address = serverKey.slice(serverKey.lastIndexOf("@") + 1);
  const colon = address.lastIndexOf(":");
  if (colon < 0) return address;
  return `${bracketedHost(address.slice(0, colon))}${address.slice(colon)}`;
}

/**
 * The lobby server a connection key (`username@host:port`) names, with the
 * host as it was saved or typed and any IPv6 brackets taken off, or null for a
 * key with no port. Pure.
 */
export function lobbyServerOfKey(
  serverKey: string,
): { host: string; port: number } | null {
  const address = serverKey.slice(serverKey.lastIndexOf("@") + 1);
  const colon = address.lastIndexOf(":");
  if (colon <= 0) return null;
  const port = Number(address.slice(colon + 1));
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host: dialHost(address.slice(0, colon)), port };
}
