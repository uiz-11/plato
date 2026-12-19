// v2 T003, D26: in the Linux container of scripts/diagram-glyphs.ts, passes
// 127.0.0.1:<port> to the Mac's Plato at host.docker.internal:<port>.
import net from "node:net"
const port = Number(process.argv[2])
net
  .createServer((c) => {
    const u = net.connect(port, "host.docker.internal")
    c.pipe(u)
    u.pipe(c)
    c.on("error", () => u.destroy())
    u.on("error", () => c.destroy())
  })
  .listen(port, "127.0.0.1")
