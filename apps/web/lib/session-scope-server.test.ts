import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const A = "a7300000-0000-0000-0000-0000000000b1";
const B = "a7300000-0000-0000-0000-0000000000b2";
const MARKET = "00000000-0000-0000-0000-00000000000a";

function jwt(payload: unknown): string {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  return `${enc({ alg: "HS256" })}.${enc(payload)}.sig`;
}

const req: { headers: Record<string, string>; token: string | null; verifies: boolean; userId: string; seen: (string | undefined)[] } = {
  headers: {},
  token: null,
  verifies: true,
  userId: "u1",
  seen: [],
};

// The tenant comes from the Host, through the resolver (review L4). Hosts this test knows:
const HOSTS: Record<string, { id: string | null; slug: string; kind: "marketplace" | "white_label"; source: "config" | "db" }> = {
  "akana.example": { id: "00000000-0000-0000-0000-00000000000a", slug: "akana", kind: "marketplace", source: "config" },
  "books.a.example": { id: "a7300000-0000-0000-0000-0000000000b1", slug: "org-a", kind: "white_label", source: "db" },
  "books.b.example": { id: "a7300000-0000-0000-0000-0000000000b2", slug: "org-b", kind: "white_label", source: "db" },
  "noid.example": { id: null, slug: "org-c", kind: "white_label", source: "config" },
};
vi.mock("@/lib/tenant-resolve", async (orig) => ({
  ...(await orig<typeof import("@/lib/tenant-resolve")>()),
  resolveRequestTenant: async (host: string) => HOSTS[host] ?? null,
}));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => req.headers[k] ?? null }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createUserClient: async () => ({
    auth: {
      getSession: async () => ({ data: { session: req.token ? { access_token: req.token } : null } }),
      getUser: async (token?: string) => {
        req.seen.push(token);
        return { data: { user: req.verifies ? { id: req.userId, email: "r@example.com" } : null } };
      },
    },
  }),
}));

const marketplace = { host: "akana.example" };
const tenantA = { host: "books.a.example" };

beforeEach(() => {
  req.headers = {};
  req.token = null;
  req.verifies = true;
  req.userId = "u1";
  req.seen = [];
});

describe("getScopedUser (F-133)", () => {
  it("verifies the exact token whose claims it reads", async () => {
    const { getScopedUser } = await import("./session-scope-server");
    req.headers = marketplace;
    req.token = jwt({ sub: "u1", role: "authenticated" });
    const got = await getScopedUser();
    expect(got?.scope).toBe("account");
    expect(got?.user.id).toBe("u1");
    expect(req.seen).toEqual([req.token]);
  });

  it("marketplace refuses a tenant token; a tenant host refuses an Akana token", async () => {
    const { getScopedUser } = await import("./session-scope-server");
    req.headers = marketplace;
    req.token = jwt({ sub: "u1", role: "tenant_reader", akana_tenant: A });
    expect(await getScopedUser()).toBeNull();
    req.headers = tenantA;
    req.token = jwt({ sub: "u1", role: "authenticated" });
    expect(await getScopedUser()).toBeNull();
  });

  it("a tenant host accepts its own scoped session and no other tenant's", async () => {
    const { getScopedUser } = await import("./session-scope-server");
    req.headers = tenantA;
    req.token = jwt({ sub: "u1", role: "tenant_reader", akana_tenant: A });
    expect(await getScopedUser()).toMatchObject({ scope: "tenant", tenantId: A });
    req.token = jwt({ sub: "u1", role: "tenant_reader", akana_tenant: B });
    expect(await getScopedUser()).toBeNull();
    // A white-label host whose tenant id is not known: the session is refused.
    req.headers = { host: "noid.example" };
    req.token = jwt({ sub: "u1", role: "tenant_reader", akana_tenant: A });
    expect(await getScopedUser()).toBeNull();
  });

  it("is signed out when Supabase does not verify the token, however good its claims look", async () => {
    const { getScopedUser } = await import("./session-scope-server");
    req.verifies = false;
    req.headers = tenantA;
    req.token = jwt({ sub: "u1", role: "tenant_reader", akana_tenant: A });
    expect(await getScopedUser()).toBeNull();
    req.headers = marketplace;
    req.token = jwt({ sub: "u1", role: "authenticated" });
    expect(await getScopedUser()).toBeNull();
  });

  it("is signed out with no session, a token for another user, a token that is not a JWT, and an unknown host", async () => {
    const { getScopedUser } = await import("./session-scope-server");
    req.headers = marketplace;
    expect(await getScopedUser()).toBeNull();
    expect(req.seen).toEqual([]);
    req.token = jwt({ sub: "u2", role: "authenticated" });
    expect(await getScopedUser()).toBeNull();
    req.token = "not-a-jwt";
    expect(await getScopedUser()).toBeNull();
    req.headers = {};
    req.token = jwt({ sub: "u1", role: "authenticated" });
    expect(await getScopedUser()).toBeNull();
    req.headers = { host: "unknown.example" };
    expect(await getScopedUser()).toBeNull();
  });

  it("L4: forged x-akana-* headers change nothing; the Host decides", async () => {
    const { getScopedUser } = await import("./session-scope-server");
    // A tenant token on the Akana host, with headers that claim tenant A.
    req.headers = { host: "akana.example", "x-akana-tenant": "org-a", "x-akana-tenant-kind": "white_label", "x-akana-tenant-id": A };
    req.token = jwt({ sub: "u1", role: "tenant_reader", akana_tenant: A });
    expect(await getScopedUser()).toBeNull();
    // Tenant A's token on tenant B's host, with headers that claim tenant A.
    req.headers = { host: "books.b.example", "x-akana-tenant": "org-a", "x-akana-tenant-kind": "white_label", "x-akana-tenant-id": A };
    expect(await getScopedUser()).toBeNull();
    // An Akana session on a tenant host, with headers that claim the marketplace.
    req.headers = { host: "books.a.example", "x-akana-tenant": "akana", "x-akana-tenant-kind": "marketplace", "x-akana-tenant-id": MARKET };
    req.token = jwt({ sub: "u1", role: "authenticated" });
    expect(await getScopedUser()).toBeNull();
  });
});
