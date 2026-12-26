// Loaded with `--import` into a Plato server under test (v3 T009): writes each
// connection its process opens to PLATO_RECORD_FILE, one JSON line each. A
// request, by `fetch` or `http`, opens a socket, and every socket of Node's
// goes through this one method. A look-up of a name is written too; the server
// also "looks up" its own address, when it starts to listen.
import dns from "node:dns"
import { appendFileSync } from "node:fs"
import net from "node:net"

const file = process.env.PLATO_RECORD_FILE
const write = (line) =>
  appendFileSync(file, JSON.stringify({ pid: process.pid, ...line }) + "\n")

write({ loaded: true })

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const [o] = net._normalizeArgs(Array.isArray(args[0]) ? args[0] : args)
  write({ to: o.path ?? `${o.host ?? "localhost"}:${o.port}` })
  return connect.apply(this, args)
}
for (const on of [dns, dns.promises]) {
  const lookup = on.lookup
  on.lookup = function (name, ...rest) {
    if (!net.isIP(name)) write({ lookup: name })
    return lookup.call(this, name, ...rest)
  }
}
