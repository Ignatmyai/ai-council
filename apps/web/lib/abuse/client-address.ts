// Client address for the limits (abuse-guard).
//
// Next 16 proxy (and route handlers) get no `request.ip`, and Next fills X-Forwarded-For with the
// socket address ONLY when the client did not send one (base-server.js: `x-forwarded-for ??= ...`),
// so without our own reverse proxy no header can be trusted. Therefore:
// - TRUST_PROXY=1 (live server: nginx in front, Next on 127.0.0.1): the LAST X-Forwarded-For entry —
//   the hop nginx appended (`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`); the
//   first entries come from the client and are ignored. X-Real-IP only if X-Forwarded-For is empty.
// - TRUST_PROXY=0 (default): no header is trusted, every request counts as one address "local".
//   Forged headers change nothing; the limits then apply to the whole site at once.

export const LOCAL_ADDRESS = "local";

type HeaderSource = { get(name: string): string | null };

function clean(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/^"|"$/g, "");
}

// Expands an IPv6 address to 8 groups; null if it does not look like IPv6.
function ipv6Groups(address: string): string[] | null {
  const plain = address.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase();
  if (!plain.includes(":") || !/^[0-9a-f:.]+$/.test(plain)) return null;
  const halves = plain.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 0 : missing !== 0) return null;
  return [...head, ...Array(Math.max(missing, 0)).fill("0"), ...tail];
}

// One key per client: IPv4-mapped IPv6 -> IPv4; IPv6 -> its /64 network (one home or server
// usually owns a whole /64, so per-address keys would be trivial to rotate).
export function normalizeAddress(raw: string): string {
  const address = clean(raw);
  if (!address) return "unknown";
  const mapped = address.match(/^(?:::ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (mapped) return mapped[1];
  const groups = ipv6Groups(address);
  if (groups) {
    return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
  }
  // IPv4 with a port ("1.2.3.4:5678") -> without the port.
  const v4 = address.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?$/);
  return v4 ? v4[1] : address.slice(0, 64);
}

export function clientAddress(headers: HeaderSource, trustProxy: boolean): string {
  if (!trustProxy) return LOCAL_ADDRESS;
  const forwarded = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map(clean)
    .filter(Boolean);
  if (forwarded.length) return normalizeAddress(forwarded[forwarded.length - 1]);
  const realIp = clean(headers.get("x-real-ip"));
  if (realIp) return normalizeAddress(realIp);
  return LOCAL_ADDRESS;
}
