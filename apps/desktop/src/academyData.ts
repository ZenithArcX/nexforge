/** A single jargon term explained at two depths. */
export interface GlossaryEntry {
  /** The term as it appears in the deep dive. */
  term: string;
  /** One-sentence plain-English meaning. */
  plain: string;
  /** What it actually is inside CPython. */
  internals: string;
}

/** A titled block of prose inside the deep dive. */
export interface DeepSection {
  heading: string;
  paragraphs: string[];
}

/** The "Simple (Human)" reading of a chapter. */
export interface SimpleChapter {
  intro: string;
  analogy: string;
  pitfall: string;
  codeExample: string;
  expectedOutput: string;
}

/** The "Deep Dive (Senior)" reading of a chapter. */
export interface DeepChapter {
  intro: string;
  sections: DeepSection[];
  codeExample: string;
  expectedOutput: string;
  glossary: GlossaryEntry[];
}

/** One textbook chapter with both reading depths. */
export interface AcademyChapter {
  id: string;
  title: string;
  category: string;
  readMinutes: number;
  epubsHint: string;
  simple: SimpleChapter;
  deep: DeepChapter;
}

/** Seed textbook shipped with the studio, in reading order. */
export const ACADEMY_CHAPTERS: AcademyChapter[] = [
  {
    id: "variables-memory",
    title: "Variables & Memory (Python Lies to You)",
    category: "fundamentals",
    readMinutes: 6,
    epubsHint: "Reference: CPython objects, `PyObject` layout, and the small-int cache.",
    simple: {
      intro:
        "A Python variable is not a box. It is a sticky note with a name on it, slapped onto an object that already exists somewhere in memory. `a = b` does not copy anything — it just writes a second name on the same object. This is why changing `b` can mysteriously change `a`, and why the code review comment 'just make a copy' is doing more work than you think.",
      analogy:
        'Think of a shared Google Doc. `a` and `b` are two browser tabs pointing at the same document. Rename the title in one tab and the other tab updates instantly, because there was only ever one document. `b = a.copy()` is "File → Make a copy" — now you have two documents and two tabs, and edits stop leaking.',
      pitfall:
        "Assuming `b = a` copies a list. It does not. Beginners then spend an hour debugging why appending to `b` also appended to `a`. Use `b = a.copy()`, `b = list(a)`, or `b = a[:]` when you actually want a second object.",
      codeExample: `a = [1, 2, 3]
b = a            # not a copy: two names, one list
b.append(4)

print(a)
print(a is b)
print(id(a) == id(b))
`,
      expectedOutput: `[1, 2, 3, 4]
True
True
`,
    },
    deep: {
      intro:
        "Every Python value is a heap-allocated `PyObject`. Assignment binds a name in a frame's fast-locals array to a pointer; it never touches the object's contents. `id()` is literally the object's address, and `is` compares those addresses.",
      sections: [
        {
          heading: "PyObject and reference counting",
          paragraphs: [
            "`PyObject` is two fields: `ob_refcnt` (a `Py_ssize_t`) and `ob_type` (a pointer to the type object). Container types extend it — `PyListObject` adds `ob_item` and `allocated`.",
            "Binding a name increments `ob_refcnt`; rebinding or leaving scope decrements it. When the count hits zero, CPython calls the type's `tp_dealloc` and the memory returns to the allocator. There is no tracing GC on the hot path — just a counter.",
          ],
        },
        {
          heading: "Small-int cache and interning",
          paragraphs: [
            "CPython pre-allocates the integers -5 through 256 in a static `small_ints[]` array. Those objects are immortal, so `a = 100; b = 100; a is b` is `True` by construction, not by luck.",
            'Short identifier-like strings get interned via `PyUnicode_InternInPlace`, which deduplicates them in a global dict. That is why `"abc" is "abc"` often looks true — and why relying on it is a bug waiting for a longer string.',
          ],
        },
        {
          heading: "Cycles and the generational GC",
          paragraphs: [
            "Reference counting cannot free a cycle: two objects pointing at each other keep each other's count above zero forever. CPython runs a generational collector over container objects to break those cycles.",
            "That collector is why `__del__` timing is not guaranteed and why `gc.collect()` exists. It is also why 'just use refcounting' is not a complete memory story.",
          ],
        },
      ],
      codeExample: `import sys

value = [1, 2, 3]
alias = value

print(id(value) == id(alias))        # one PyObject, two names
print(sys.getrefcount(value) >= 3)   # value, alias, temporary argument

alias.append(4)
print(value)                         # the same object grew
`,
      expectedOutput: `True
True
[1, 2, 3, 4]
`,
      glossary: [
        {
          term: "PyObject",
          plain: "The base struct every Python value is built from.",
          internals:
            "Two fields: `ob_refcnt` (a `Py_ssize_t`) and `ob_type` (a pointer to the type object). `id()` returns its address.",
        },
        {
          term: "Reference count",
          plain: "A tally of how many names currently point at a value.",
          internals:
            "`ob_refcnt` is incremented on bind and decremented on rebind or scope exit; reaching zero calls `tp_dealloc`.",
        },
        {
          term: "Small-int cache",
          plain: "Python pre-builds the integers -5 through 256.",
          internals:
            "A static `small_ints[]` array of immortal objects, so `is` on those values is identity-stable.",
        },
        {
          term: "String interning",
          plain: "Short identifier-like strings are shared instead of duplicated.",
          internals:
            "`PyUnicode_InternInPlace` deduplicates in a global dict; interned strings live for the interpreter's lifetime.",
        },
        {
          term: "Generational GC",
          plain: "The cleanup pass for objects that reference each other.",
          internals:
            "Reference counting cannot free cycles, so a generational collector scans container objects; `gc.collect()` forces a pass.",
        },
      ],
    },
  },
  {
    id: "lists-vs-tuples",
    title: "Lists vs Tuples (Mutable Chaos vs Frozen Peace)",
    category: "collections",
    readMinutes: 5,
    epubsHint: "Reference: `PyListObject` over-allocation and `PyTupleObject` immutability.",
    simple: {
      intro:
        "A list is a whiteboard: wipe it, rewrite it, add rows. A tuple is a laminated card: you can read it forever, but the marker is not included. Both hold ordered items; only one lets you change them after creation. Choosing wrong is how you end up with a 'constant' config that some other function quietly rewrote at 3am.",
      analogy:
        "A list is a shopping cart — you add, remove, and swap items while walking the aisles. A tuple is the printed receipt — it records exactly what happened and refuses to be edited, which is precisely why you can file it, hash it, and use it as a dict key.",
      pitfall:
        "Believing a tuple is deeply immutable. `t = ([1, 2],)` is a tuple, but the list inside it is still mutable: `t[0].append(3)` works fine. Tuples freeze the structure, not the contents.",
      codeExample: `point = (3, 4)
print(point[0])

try:
    point[0] = 99
except TypeError as error:
    print("nope:", error)

bag = [3, 4]
bag[0] = 99
print(bag)
`,
      expectedOutput: `3
nope: 'tuple' object does not support item assignment
[99, 4]
`,
    },
    deep: {
      intro:
        "`list` and `tuple` are both arrays of `PyObject *`, but only one of them can grow. That single difference drives the memory layout, the growth strategy, and whether the object is hashable.",
      sections: [
        {
          heading: "PyListObject: a pointer array with spare capacity",
          paragraphs: [
            "`PyListObject` holds `ob_item` (a `PyObject **`), `ob_size` (how many slots are used), and `allocated` (how many exist). `len()` reads `ob_size`; it never walks the array.",
            "`append` writes into the next free slot. When `ob_size == allocated`, CPython reallocates to roughly `newsize + (newsize >> 3) + 6` — about 12.5% headroom plus a constant. That over-allocation is what makes `append` amortized O(1) instead of O(n).",
          ],
        },
        {
          heading: "PyTupleObject: fixed at birth",
          paragraphs: [
            "`PyTupleObject` stores its items inline in a fixed-size `ob_item[]` array declared at the end of the struct. There is no `allocated` field and no resize path, so a tuple costs exactly one allocation.",
            "That compactness is why tuples are cheaper per element and why CPython keeps a free list of small tuples for fast reuse.",
          ],
        },
        {
          heading: "Why hashability follows",
          paragraphs: [
            "A dict key must have a stable hash. A list's contents can change, so its hash would change, so `list` sets `__hash__ = None`. A tuple hashes its elements in order and is therefore hashable — as long as every element is hashable too.",
            "`([1],)` raises `TypeError: unhashable type: 'list'` for exactly this reason.",
          ],
        },
        {
          heading: "`+=` is not `+`",
          paragraphs: [
            "`list.__iadd__` calls `list_extend` and mutates in place, keeping the same object identity. `tuple` has no `__iadd__`, so `t += (4,)` falls back to `__add__`, builds a brand-new tuple, and rebinds the name.",
            "That is why `alias = my_list; my_list += [1]` is visible through `alias`, while the tuple equivalent silently leaves `alias` pointing at the old object.",
          ],
        },
      ],
      codeExample: `frozen = (1, 2, 3)
chaos = [1, 2, 3]

chaos += [4]          # in-place extend: same list object
print(chaos)

frozen += (4,)        # rebinds the name to a NEW tuple
print(frozen)

alias = chaos
chaos += [5]
print(alias)          # alias saw the mutation
`,
      expectedOutput: `[1, 2, 3, 4]
(1, 2, 3, 4)
[1, 2, 3, 4, 5]
`,
      glossary: [
        {
          term: "PyListObject",
          plain: "The C struct behind `list`.",
          internals:
            "Holds `ob_item` (a `PyObject **` array), `ob_size` (used slots), and `allocated` (capacity).",
        },
        {
          term: "Over-allocation",
          plain: "Lists reserve spare slots so appends stay cheap.",
          internals:
            "Growth is roughly `newsize + (newsize >> 3) + 6`, giving amortized O(1) `append`.",
        },
        {
          term: "PyTupleObject",
          plain: "The C struct behind `tuple`.",
          internals:
            "A fixed-size inline `ob_item[]` array with no capacity field and no resize path.",
        },
        {
          term: "Hashable",
          plain: "Usable as a dict key or set member.",
          internals:
            "Requires `__hash__` and `__eq__`; a tuple inherits them only when every element is hashable.",
        },
        {
          term: "In-place operator",
          plain: "`+=` mutates the object instead of rebinding the name.",
          internals:
            "`list.__iadd__` calls `list_extend`; tuples have no `__iadd__`, so `+=` falls back to `__add__` and rebinds.",
        },
      ],
    },
  },
  {
    id: "dicts-hash-tables",
    title: "Dicts & Hash Tables (O(1) Magic Tricks)",
    category: "collections",
    readMinutes: 6,
    epubsHint: "Reference: PEP 412 compact dicts, open addressing, and load-factor resizing.",
    simple: {
      intro:
        "A dict is a set of labelled drawers. You do not open every drawer to find 'ada' — you compute where 'ada' should live and go straight there. That is the whole trick behind O(1) lookup, and it is why dicts are the workhorse of every Python program you have ever profiled.",
      analogy:
        "A coat check. You hand over a coat, get a numbered ticket, and later the attendant walks straight to the right hook. They do not rummage through every coat. The ticket number is the hash; the hook is the slot.",
      pitfall:
        "Mutating a dict while iterating it. `for key in scores: del scores[key]` raises `RuntimeError: dictionary changed size during iteration`. Iterate over `list(scores)` or build a new dict instead.",
      codeExample: `scores = {"ada": 10, "grace": 20}
scores["linus"] = 30

print(scores["ada"])
print("grace" in scores)
print(len(scores))
print(list(scores))
`,
      expectedOutput: `10
True
3
['ada', 'grace', 'linus']
`,
    },
    deep: {
      intro:
        "A CPython dict is an open-addressing hash table with a compact layout: a sparse index array of integers pointing into a dense array of key/value entries. Lookup is one hash, a few probes, and one `__eq__`.",
      sections: [
        {
          heading: "Compact layout (PEP 412)",
          paragraphs: [
            "`PyDictObject` points at a `PyDictKeysObject` holding `dk_indices` (a sparse array of `int32`/`int64` slot indices) and `dk_entries` (a dense array of `PyDictKeyEntry { hash, key, value }`).",
            "Iteration walks `dk_entries` in insertion order, which is why dicts are ordered since 3.7 — not a special case, just a consequence of the layout.",
          ],
        },
        {
          heading: "Open addressing, not chaining",
          paragraphs: [
            "There are no buckets of linked lists. On a collision CPython perturbs the hash (`perturb >>= 5` each round) and probes another slot until it finds the key or an empty slot.",
            "Deletion leaves a dummy marker rather than a hole, so probe sequences stay intact until the next resize compacts the table.",
          ],
        },
        {
          heading: "Load factor and resizing",
          paragraphs: [
            "The table resizes when it is roughly two-thirds full (`used * 3 >= usable * 2`). Resizing allocates a bigger index array and reinserts every entry — an O(n) operation that amortizes to O(1) per insert.",
            "That is why pre-sizing with `dict.fromkeys` or a comprehension can beat a loop of individual assignments on large inputs.",
          ],
        },
        {
          heading: "Hash and equality",
          paragraphs: [
            "`hash(key)` picks the starting slot; `__eq__` confirms the match after a collision. Both must agree: equal objects must have equal hashes, or lookups silently fail.",
            "Custom classes get identity-based `__hash__` and `__eq__` by default. Override `__eq__` without `__hash__` and Python sets `__hash__ = None`, making instances unhashable.",
          ],
        },
      ],
      codeExample: `class AlwaysEqual:
    def __init__(self, name):
        self.name = name

    def __hash__(self):
        return 1          # every instance collides

    def __eq__(self, other):
        return isinstance(other, AlwaysEqual) and self.name == other.name

    def __repr__(self):
        return f"AlwaysEqual({self.name!r})"

table = {AlwaysEqual("a"): 1, AlwaysEqual("b"): 2}
print(len(table))
print(table[AlwaysEqual("b")])
`,
      expectedOutput: `2
2
`,
      glossary: [
        {
          term: "Hash table",
          plain: "A structure that jumps straight to a slot instead of scanning.",
          internals:
            "`PyDictObject` points at a `PyDictKeysObject` holding a sparse index array and a dense entry array.",
        },
        {
          term: "Open addressing",
          plain: "Collisions probe forward instead of chaining.",
          internals:
            "Perturb-based probing (`perturb >>= 5` per round); no linked lists, no buckets.",
        },
        {
          term: "Load factor",
          plain: "How full the table gets before it grows.",
          internals: "Resize triggers at `used * 3 >= usable * 2`, roughly two-thirds full.",
        },
        {
          term: "Compact dict",
          plain: "Keys and values live in one dense array.",
          internals:
            "PEP 412: sparse `dk_indices` of integers plus dense `dk_entries`; iteration follows insertion order.",
        },
        {
          term: "__hash__ / __eq__",
          plain: "The two methods a dict uses to find a key.",
          internals:
            "`__hash__` picks the starting slot; `__eq__` confirms the match after a collision. Equal objects must hash equally.",
        },
      ],
    },
  },
  {
    id: "functions-stack-recursion",
    title: "Functions, Stack Frames & Recursion (Don't Blow the Stack)",
    category: "control flow",
    readMinutes: 6,
    epubsHint: "Reference: `PyFrameObject`, the value stack, and `sys.setrecursionlimit`.",
    simple: {
      intro:
        "A function is a recipe card. Defining it writes the card; calling it cooks the dish. Every call gets its own workspace — its own local variables — and when the function returns, that workspace is thrown away. Recursion is just a recipe that calls itself, which is elegant right up until it is not.",
      analogy:
        "A stack of sticky notes on your desk. Each call adds a note with its own numbers on it. When the function finishes, you peel that note off and read the one underneath. Forget the base case and you keep adding notes until the desk — and the interpreter — gives up.",
      pitfall:
        "Writing recursion without a base case, or with one that is never reached. `def f(n): return f(n - 1)` looks harmless and dies with `RecursionError` after about a thousand frames. Always ask: what makes this stop?",
      codeExample: `def countdown(n):
    if n == 0:
        print("liftoff")
        return
    print(n)
    countdown(n - 1)

countdown(3)
`,
      expectedOutput: `3
2
1
liftoff
`,
    },
    deep: {
      intro:
        "A call pushes a frame: a record of the function's locals, its evaluation stack, and a pointer back to the caller. CPython caps that chain at 1000 by default, and the cap exists because the interpreter itself runs on the C stack.",
      sections: [
        {
          heading: "Frames and the value stack",
          paragraphs: [
            "Each call creates a frame holding the code object, the fast-locals array, and a value stack used by the bytecode. `f_back` links it to the caller, forming the call stack you see in a traceback.",
            "CPython 3.11 replaced heap-allocated `PyFrameObject`s with lighter `_PyInterpreterFrame` structs allocated on a chunked stack, which is a large part of the 3.11 speedup.",
          ],
        },
        {
          heading: "The recursion limit",
          paragraphs: [
            "`sys.getrecursionlimit()` defaults to 1000. Exceeding it raises `RecursionError` before the C stack overflows — a guard rail, not a suggestion.",
            "`sys.setrecursionlimit(100000)` is legal and dangerous: the Python-level check passes, then the C stack overflows and the process segfaults with no traceback.",
          ],
        },
        {
          heading: "No tail-call optimization",
          paragraphs: [
            "CPython does not reuse frames for tail calls. `return f(x)` still pushes a new frame, so 'tail recursion is a loop' is true in Scheme and false here.",
            "Convert deep recursion to an explicit loop with a list as your stack when depth is data-dependent.",
          ],
        },
      ],
      codeExample: `import sys

def depth(n):
    return 0 if n == 0 else 1 + depth(n - 1)

print(depth(10))
print(sys.getrecursionlimit())

def runaway(n):
    return runaway(n + 1)

try:
    runaway(0)
except RecursionError as error:
    print("caught:", type(error).__name__)
`,
      expectedOutput: `10
1000
caught: RecursionError
`,
      glossary: [
        {
          term: "Frame",
          plain: "The record of one active function call.",
          internals:
            "Holds the code object, fast locals, and a value stack; `f_back` links it to the caller.",
        },
        {
          term: "Call stack",
          plain: "The chain of frames from the entry point to the current call.",
          internals: "Frames linked through `f_back`; each call pushes one, each return pops it.",
        },
        {
          term: "Recursion limit",
          plain: "The cap on how deeply calls can nest.",
          internals:
            "`sys.getrecursionlimit()` defaults to 1000; exceeding it raises `RecursionError`.",
        },
        {
          term: "C stack",
          plain: "The native stack the interpreter itself runs on.",
          internals:
            "Deep Python recursion can overflow it before the limit trips; raising the limit trades a clean error for a segfault.",
        },
        {
          term: "Tail-call optimization",
          plain: "Reusing a frame for a call in tail position.",
          internals: "CPython does not implement it; `return f(x)` always pushes a new frame.",
        },
      ],
    },
  },
];
