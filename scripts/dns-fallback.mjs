/**
 * Plain English: some internet providers refuse to look up database host
 * names such as *.neon.tech (a DNS-level block), even though the database
 * itself is reachable. For LOCAL scripts only (e.g. `npm run db:setup`), this
 * file says: "if the normal name lookup fails, ask Cloudflare (1.1.1.1) or
 * Google (8.8.8.8) public DNS instead". The live site on Vercel never loads it.
 */
import dns from "node:dns";

const resolver = new dns.Resolver();
resolver.setServers(["1.1.1.1", "8.8.8.8"]);
const systemLookup = dns.lookup;

dns.lookup = function lookupWithFallback(hostname, options, callback) {
  if (typeof options === "function") {
    callback = options;
    options = {};
  } else if (typeof options === "number") {
    options = { family: options };
  }
  const opts = options ?? {};
  systemLookup.call(dns, hostname, opts, (err, address, family) => {
    if (!err) return callback(null, address, family);
    resolver.resolve4(hostname, (err4, addresses) => {
      if (err4 || !addresses?.length) return callback(err); // keep the original error
      if (opts.all) return callback(null, addresses.map((a) => ({ address: a, family: 4 })));
      callback(null, addresses[0], 4);
    });
  });
};
