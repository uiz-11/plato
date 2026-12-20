import type { Arrow, Box, Look } from "@/lib/tutor/pieces"

// v2 T003: the diagrams the tests draw (tasks, T003 Verify; D31). The page
// /test/diagrams shows the same ones as the unit tests use.

export interface Fixture {
  name: string
  boxes: Box[]
  arrows: Arrow[]
  description: string
}

const f: Look = "focus"
const q: Look = "quiet"

type B = [
  id: string,
  words: string,
  look?: Look,
  small?: string,
  smallLook?: Look,
]
const boxes = (...bs: B[]): Box[] =>
  bs.map(([id, words, look, small, smallLook]) => ({
    id,
    words,
    ...(look ? { look } : {}),
    ...(small
      ? { small: { words: small, ...(smallLook ? { look: smallLook } : {}) } }
      : {}),
  }))
/** `a>b` or `a>b:words`, with `_` for a space in the words. */
const arrows = (s: string): Arrow[] =>
  s
    .split(" ")
    .filter(Boolean)
    .map((x) => {
      const [path, words] = x.split(":")
      const [from, to] = path.split(">")
      return { from, to, ...(words ? { words: words.replace(/_/g, " ") } : {}) }
    })

/** The storyboard's diagrams and the four of the trial lesson. */
export const NAMED: Fixture[] = [
  {
    name: "F5",
    boxes: boxes(
      ["o", "Orders"],
      ["r", "Riders"],
      ["t", "Tracking"],
      ["m", "Maps"]
    ),
    arrows: arrows("o>m r>m t>m"),
    description: "Orders, Riders and Tracking each send messages to Maps.",
  },
  {
    name: "F10",
    boxes: boxes(
      ["o", "Orders", undefined, "proxy", f],
      ["r", "Riders", undefined, "proxy", f],
      ["t", "Tracking", undefined, "proxy", f],
      ["m", "Maps", undefined, "proxy", f]
    ),
    arrows: arrows("o>m r>m t>m"),
    description:
      "Every program now has a proxy, and the messages go from proxy to proxy.",
  },
  {
    name: "F14",
    boxes: boxes(
      ["o", "Orders", undefined, "?", f],
      ["m", "Maps", undefined, "?", f]
    ),
    arrows: arrows("o>m"),
    description:
      "Orders sends a message to Maps; what stands beside each is the question.",
  },
  {
    name: "F15",
    boxes: boxes(
      ["i", "istiod", f],
      ["o", "Orders", undefined, "proxy", q],
      ["m", "Maps", undefined, "proxy", q]
    ),
    arrows: arrows("i>o:rules i>m o>m"),
    description: "istiod sends the rules to the proxies of Orders and Maps.",
  },
  {
    name: "F16",
    boxes: boxes(
      ["b", "Boss, at lunch"],
      ["x", "Worker", undefined, "rules", f],
      ["y", "Worker", undefined, "rules", f],
      ["z", "Worker", undefined, "rules", f]
    ),
    arrows: [],
    description:
      "The boss is at lunch, and each worker has the rules with them.",
  },
  {
    name: "Trial 1",
    boxes: boxes(
      ["a", "订单", undefined, "proxy", f],
      ["c", "购物车", undefined, "proxy", f],
      ["f", "库存", undefined, "proxy", f]
    ),
    arrows: arrows("a>f c>f"),
    description: "订单和购物车都通过 proxy 找库存。",
  },
  {
    name: "Trial 2",
    boxes: boxes(
      ["l", "小林"],
      ["i", "istiod", f],
      ["a", "订单", undefined, "proxy", q],
      ["b", "购物车", undefined, "proxy", q]
    ),
    arrows: arrows("l>i:写一次规则 i>a:发设置 i>b:发设置"),
    description: "小林把规则写一次给 istiod，istiod 把设置发给每个 proxy。",
  },
  {
    name: "Trial 3",
    boxes: boxes(
      ["a", "订单程序", undefined, "Envoy", q],
      ["d", "库存程序", undefined, "Envoy", q],
      ["i", "istiod", f]
    ),
    arrows: arrows("a>d:请求 i>a:设置 i>d:设置"),
    description:
      "订单程序的请求经两个 Envoy 到库存程序，istiod 给两个 Envoy 设置。",
  },
  {
    name: "Trial 4",
    boxes: boxes(
      ["a", "订单程序", undefined, "Envoy", q],
      ["d", "库存程序", undefined, "Envoy", q],
      ["i", "istiod", f],
      ["l", "小林"]
    ),
    arrows: arrows("a>d:请求 l>i:写一次规则 i>a:下发设置 i>d:下发设置"),
    description:
      "小林写一次规则，istiod 下发设置给两个 Envoy，请求从订单程序到库存程序。",
  },
]

/** Words exactly `width` wide: Chinese characters (2 each) or English letters. */
export function wordsOf(
  width: number,
  chinese: boolean,
  pick: (n: number) => number = () => 0
): string {
  if (chinese) {
    const s = Array.from(
      { length: Math.floor(width / 2) },
      () => HAN[pick(HAN.length)]
    ).join("")
    return width % 2 ? s + "a" : s
  }
  return Array.from(
    { length: width },
    () => LETTERS[pick(LETTERS.length)]
  ).join("")
}
const HAN =
  "的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可"
const LETTERS = "etaoinshrdlucmfwypvbgkETAOINSHRDLW"

export type Shape = "chain" | "out" | "in" | "circle"

/** T003 Verify, D27: a chain, a star around the first box either way, or a circle, of n boxes. */
export function shape(
  kind: Shape,
  n: number,
  words: number,
  small: number,
  chinese: boolean
): Fixture {
  const bs: Box[] = Array.from({ length: n }, (_, i) => ({
    id: `b${i}`,
    // n is 8.2 px, wider than the average lower-case letter (7.4 px); 16 Ws (213 px) fit no two boxes side by side.
    words: chinese ? wordsOf(words, true) : "n".repeat(words),
    ...(small
      ? { small: { words: chinese ? wordsOf(small, true) : "n".repeat(small) } }
      : {}),
  }))
  const as: Arrow[] =
    kind === "circle"
      ? bs.map((_, i) => ({ from: `b${i}`, to: `b${(i + 1) % n}` }))
      : bs
          .slice(1)
          .map((_, i) =>
            kind === "chain"
              ? { from: `b${i}`, to: `b${i + 1}` }
              : kind === "out"
                ? { from: "b0", to: `b${i + 1}` }
                : { from: `b${i + 1}`, to: "b0" }
          )
  return {
    name: `${kind} of ${n}, words ${words}${small ? `, small ${small}` : ""}, ${chinese ? "Chinese" : "English"}`,
    boxes: bs,
    arrows: as,
    description: `A ${kind} of ${n} boxes.`,
  }
}

/**
 * D160: the widths sure to fit, as [box words, small box words]: every chain
 * and star below is drawn with them. `tutor/lesson.md` and `meeting.md` give
 * the tutor these numbers.
 */
export const SURE_FIT = [
  [16, 0],
  [8, 5],
] as const

/** Every shape the Verify of T003 and D27 name. */
export function shapes(): Fixture[] {
  const out: Fixture[] = []
  for (const [words, small] of SURE_FIT)
    for (const kind of ["chain", "out", "in"] as const)
      for (let n = 2; n <= 6; n++)
        for (const chinese of [false, true])
          out.push(shape(kind, n, words, small, chinese))
  for (let n = 3; n <= 6; n++)
    for (const chinese of [false, true])
      out.push(shape("circle", n, 8, 0, chinese))
  return out
}

/** mulberry32 */
function random(seed: number) {
  let s = seed | 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface MadeUp extends Fixture {
  size: number
  withWords: boolean
  withSmall: boolean
}

export const MADE_UP_SEED = 2026

/**
 * D31: 200 diagrams of each size from 2 to 6 boxes. Every box is joined to one
 * before it by an arrow either way, and 0 to 2 arrows more; words 2 to 16 wide;
 * half in Chinese, half in English letters; half with small boxes 2 to 8 wide on
 * about half their boxes; half with words 2 to 16 wide on about half their arrows.
 */
export function madeUp(seed = MADE_UP_SEED): MadeUp[] {
  const r = random(seed)
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1))
  const pick = (n: number) => Math.floor(r() * n)
  const out: MadeUp[] = []
  for (let i = 0; i < 1000; i++) {
    const n = 2 + Math.floor(i / 200)
    const chinese = i % 2 === 0
    const smalls = Math.floor(i / 2) % 2 === 0
    const words = Math.floor(i / 4) % 2 === 0
    const bs: Box[] = Array.from({ length: n }, (_, j) => ({
      id: `b${j}`,
      words: wordsOf(int(2, 16), chinese, pick),
      ...(smalls && r() < 0.5
        ? { small: { words: wordsOf(int(2, 8), chinese, pick) } }
        : {}),
    }))
    const as: Arrow[] = []
    const add = (a: number, b: number) => {
      if (a === b || as.some((x) => x.from === `b${a}` && x.to === `b${b}`))
        return
      as.push({
        from: `b${a}`,
        to: `b${b}`,
        ...(words && r() < 0.5
          ? { words: wordsOf(int(2, 16), chinese, pick) }
          : {}),
      })
    }
    for (let j = 1; j < n; j++) {
      const k = int(0, j - 1)
      if (r() < 0.5) add(j, k)
      else add(k, j)
    }
    for (let k = int(0, 2); k > 0; k--) add(int(0, n - 1), int(0, n - 1))
    out.push({
      name: `made-up ${i}`,
      size: n,
      boxes: bs,
      arrows: as,
      description: `Made-up diagram ${i}.`,
      withWords: as.some((a) => a.words),
      withSmall: bs.some((b) => b.small),
    })
  }
  return out
}

/**
 * D30: a diagram whose words on arrows are placed only after more than 20,000
 * tries (made-up 819 of seed 7, kept as it was found). T014: seed 4's 914,
 * used before, is drawn at once by D144's one box over two.
 */
export const SLOW: Fixture = {
  name: "slow",
  boxes: [
    { id: "b0", words: "mpnvfvADDhhRda" },
    { id: "b1", words: "gfdLkLW" },
    { id: "b2", words: "HaSeEdwbdbWfkHvS" },
    { id: "b3", words: "HAWwkDDALLc" },
    { id: "b4", words: "rbnHSrw" },
    { id: "b5", words: "NepIiL" },
  ],
  arrows: [
    { from: "b0", to: "b1", words: "Nphnifv" },
    { from: "b2", to: "b1" },
    { from: "b3", to: "b0" },
    { from: "b0", to: "b4", words: "pgNDRTyeLOSwnbo" },
    { from: "b5", to: "b0" },
    { from: "b0", to: "b2", words: "gT" },
    { from: "b0", to: "b3", words: "rmusANHObeya" },
  ],
  description: "A diagram that takes many tries.",
}

/** T003 Verify: blue, grey and white boxes, each large and small. */
export const LOOKS: Fixture = {
  name: "Looks",
  boxes: [
    { id: "a", words: "Blue", look: "focus", small: { words: "white" } },
    {
      id: "b",
      words: "Grey",
      look: "quiet",
      small: { words: "blue", look: "focus" },
    },
    { id: "c", words: "White", small: { words: "grey", look: "quiet" } },
  ],
  arrows: [
    { from: "a", to: "b" },
    { from: "b", to: "c" },
  ],
  description: "Every look of a box.",
}

/** D147, One box over two: Billing over Auth and Logs, Auth to Logs, with a fourth box; not F15. */
export const OVER_TWO: Fixture = {
  name: "Over two",
  boxes: boxes(
    ["x", "Billing"],
    ["p", "Auth"],
    ["q", "Logs"],
    ["s", "Payments"]
  ),
  arrows: arrows("x>p x>q p>q s>x"),
  description:
    "Payments asks Billing, which asks Auth and Logs; Auth tells Logs.",
}

/** D147: its mirror, Auth and Logs given in the other order; Auth still stands on the left. */
export const OVER_TWO_MIRROR: Fixture = {
  ...OVER_TWO,
  name: "Over two, mirror",
  boxes: [0, 2, 1, 3].map((i) => OVER_TWO.boxes[i]),
}

/**
 * D144: a box over two whose two are too wide for one row (16 of the widest
 * lower-case letters each), so another layout draws it.
 */
export const OVER_TWO_TOO_WIDE: Fixture = {
  name: "Over two, too wide",
  boxes: boxes(["x", "Billing"], ["p", "n".repeat(16)], ["q", "m".repeat(16)]),
  arrows: arrows("x>p x>q p>q"),
  description: "Billing asks two wide boxes, and the first tells the second.",
}

/** D144: diagrams it does not apply to. */
export const NOT_OVER_TWO: Fixture[] = [
  {
    name: "Two arrows into a box",
    boxes: boxes(["x", "Billing"], ["p", "Auth"], ["q", "Logs"], ["r", "Mail"]),
    arrows: arrows("p>x q>x p>q p>r"),
    description: "Auth and Logs tell Billing; Auth tells Logs and Mail.",
  },
  {
    name: "A third arrow out",
    boxes: boxes(["x", "Billing"], ["p", "Auth"], ["q", "Logs"], ["r", "Mail"]),
    arrows: arrows("x>p x>q x>r p>q"),
    description: "Billing asks Auth, Logs and Mail; Auth tells Logs.",
  },
  {
    name: "Joined only through another",
    boxes: boxes(["x", "Billing"], ["p", "Auth"], ["q", "Logs"], ["r", "Mail"]),
    arrows: arrows("x>p x>q p>r r>q"),
    description: "Billing asks Auth and Logs; Auth tells Logs through Mail.",
  },
]

/**
 * D147, A small box faces its arrows, drawn top to bottom: Billing's proxy
 * faces Mail's, up and to its left, where `main` put it on the right.
 */
export const FACING: Fixture = {
  name: "Facing",
  boxes: boxes(
    ["a", "Users"],
    ["b", "Mail", undefined, "proxy", q],
    ["c", "Billing", undefined, "proxy", q],
    ["d", "Queue"],
    ["e", "Cache"]
  ),
  arrows: arrows("b>c a>e a>d a>b e>d"),
  description: "Users asks Mail, Queue and Cache; Mail's proxy asks Billing's.",
}

/** D147: its mirror, the arrow between the proxies the other way, so each takes the other side. */
export const FACING_MIRROR: Fixture = {
  ...FACING,
  name: "Facing, mirror",
  arrows: arrows("c>b a>e a>d a>b e>d"),
}

/** T014's diagrams, shown on /test/diagrams?set=rules. */
export const RULE_FIXTURES: Fixture[] = [
  OVER_TWO,
  OVER_TWO_MIRROR,
  OVER_TWO_TOO_WIDE,
  ...NOT_OVER_TWO,
  FACING,
  FACING_MIRROR,
]
