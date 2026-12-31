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
  {
    id: "loops-iterators-generators",
    title: "Loops, Iterators & Generators (Lazy on Purpose)",
    category: "control flow",
    readMinutes: 6,
    epubsHint: "Reference: the iterator protocol (`__iter__`/`__next__`) and generator frames.",
    simple: {
      intro:
        "A `for` loop never asks a sequence for its length. It asks for an iterator, then calls `next()` until something raises `StopIteration`. A generator is the lazy version of that idea: it produces one value per call and then freezes mid-function, keeping its local variables exactly where it left off. That is why streaming a gigabyte through a generator does not blow up your RAM, and why iterating the same generator twice gives you nothing the second time.",
      analogy:
        "A vending machine versus a delivery truck. A list is the truck: it arrives with everything at once, parked in your driveway. A generator is the vending machine: it holds the stock internally and dispenses one item per button press. Press it after it is empty and you get nothing at all — not a fresh restock.",
      pitfall:
        "Calling `list(gen)` for debugging and then continuing to use `gen`. A generator is single-use; the debug call drained it. If you need to iterate twice, materialize it once into a list and pass that around.",
      codeExample: `def countdown(n):
    while n > 0:
        yield n
        n -= 1

gen = countdown(3)
print(type(gen).__name__)
print(list(gen))
print(list(gen))
`,
      expectedOutput: `generator
[3, 2, 1]
[]
`,
    },
    deep: {
      intro:
        "`for` desugars to `iter(obj)` plus repeated `next()` calls. Anything implementing `__iter__` and `__next__` is an iterator; anything implementing only `__iter__` is merely iterable. Generators implement the protocol for you by compiling the function body into a resumable frame.",
      sections: [
        {
          heading: "The protocol in two methods",
          paragraphs: [
            "`__iter__` must return an iterator. `__next__` returns the next value or raises `StopIteration` to end the loop. `for` catches that exception — you never see it.",
            "A generator object is already an iterator, so its `__iter__` returns `self`. That is exactly why a drained generator stays drained.",
          ],
        },
        {
          heading: "Suspended frames",
          paragraphs: [
            "Calling a generator function runs no code; it allocates a generator object wrapping a frame. Each `next()` resumes the frame at its last `yield` and runs until the next one.",
            "Locals live in that frame between resumptions, which is why a generator holds memory proportional to its own state, not to the data it produces.",
          ],
        },
        {
          heading: "When lazy is slower",
          paragraphs: [
            "Generator expressions pay a per-item frame-resumption cost; a tight list comprehension is usually faster per element because it is one bytecode loop.",
            "Choose laziness for unbounded or huge inputs, and eagerness when you need to index, re-iterate, or take `len()`.",
          ],
        },
      ],
      codeExample: `class Countdown:
    def __init__(self, start):
        self.current = start

    def __iter__(self):
        return self

    def __next__(self):
        if self.current <= 0:
            raise StopIteration
        value = self.current
        self.current -= 1
        return value

print(list(Countdown(3)))

def gen():
    yield 1
    yield 2

g = gen()
print(next(g), next(g))
print(hasattr(g, "__iter__"), hasattr(g, "__next__"))
`,
      expectedOutput: `[3, 2, 1]
1 2
True True
`,
      glossary: [
        {
          term: "Iterable",
          plain: "Something a `for` loop can walk.",
          internals: "Defines `__iter__`, which returns an iterator object.",
        },
        {
          term: "Iterator",
          plain: "The cursor doing the walking.",
          internals:
            "Defines `__next__`; returns values until it raises `StopIteration`.",
        },
        {
          term: "Generator",
          plain: "A function that pauses instead of returning.",
          internals:
            "Calling it allocates a suspended frame; each `next()` resumes from the last `yield`.",
        },
        {
          term: "StopIteration",
          plain: "The signal that a loop is finished.",
          internals: "Raised by `__next__`; `for` catches it silently to exit the loop.",
        },
        {
          term: "Single-use",
          plain: "A generator can only be consumed once.",
          internals: "`__iter__` returns `self`, so a drained generator keeps yielding nothing.",
        },
      ],
    },
  },
  {
    id: "comprehensions-vs-maps",
    title: "List Comprehensions vs Maps (One-Liner Ego Traps)",
    category: "collections",
    readMinutes: 5,
    epubsHint: "Reference: bytecode shapes for comprehension loops versus `map`/`filter`.",
    simple: {
      intro:
        "A list comprehension is a `for` loop that went to the gym and lost the boilerplate. It reads as one sentence, allocates one list, and beats hand-written append loops in almost every microbenchmark. `map` is its older cousin: it applies a function without building its own loop. Both are fine. What is not fine is nesting three comprehensions into a single line and calling it elegant.",
      analogy:
        "A comprehension is an assembly line with a quality gate: every item walks past the `if`, then gets transformed. `map` is a stamping press that only does the transform. Shove the whole factory floor into one expression and the next reader needs a diagram to see where anything happens.",
      pitfall:
        "Using a comprehension purely for side effects — `[print(x) for x in items]` builds a throwaway list of `None`. If you are not collecting results, write a plain `for` loop.",
      codeExample: `squares = [n * n for n in range(5)]
print(squares)

evens = [n for n in range(10) if n % 2 == 0]
print(evens)

mapped = list(map(lambda n: n * n, range(5)))
print(mapped)
`,
      expectedOutput: `[0, 1, 4, 9, 16]
[0, 2, 4, 6, 8]
[0, 1, 4, 9, 16]
`,
    },
    deep: {
      intro:
        "A comprehension compiles to a dedicated bytecode loop that appends into a hidden accumulator; `map` compiles to a C-level loop calling a callable per element. The performance gap is real but smaller than the syntax gap suggests, and the semantics differ in ways that matter.",
      sections: [
        {
          heading: "Two shapes of iteration",
          paragraphs: [
            "The comprehension's loop lives in Python bytecode, so each element costs several `FOR_ITER` steps plus a `LIST_APPEND` opcode.",
            "`map` runs its loop in C and only calls back into Python for the transform. With a built-in callable such as `str.upper`, no Python frame is created per element at all, which is where the speedup actually comes from.",
          ],
        },
        {
          heading: "Laziness is a choice, not a bonus",
          paragraphs: [
            "A square-bracket comprehension is eager and materialized; a generator expression is lazy. `map` is also lazy in Python 3 — wrap it in `list()` when you need indexing or a length.",
            "Nested comprehensions evaluate left-to-right, outermost first: `[x + y for x in range(2) for y in range(2)]` is two nested loops, not a cartesian product helper.",
          ],
        },
        {
          heading: "Scope and readability budgets",
          paragraphs: [
            "A comprehension has its own scope in Python 3, so its loop variable does not leak. Modifying an outer list from inside one is usually a sign you wanted a plain loop.",
            "Past two `for` clauses or one non-trivial condition, a named function beats a one-liner. Nobody has ever been thanked for a 140-character comprehension.",
          ],
        },
      ],
      codeExample: `lazy = (n * n for n in range(1000000))
print(type(lazy).__name__)

eager = [n * n for n in range(3)]
print(eager)

nested = [x + y for x in range(2) for y in range(2)]
print(nested)
`,
      expectedOutput: `generator
[0, 1, 4]
[0, 1, 1, 2]
`,
      glossary: [
        {
          term: "Comprehension scope",
          plain: "The loop variable stays inside the brackets.",
          internals: "Python 3 compiles a comprehension into its own implicit function scope.",
        },
        {
          term: "Eager vs lazy",
          plain: "Build everything now, or one item at a time.",
          internals:
            "`[...]` materializes a list; `(...)` yields a generator; `map` returns a lazy iterator.",
        },
        {
          term: "LIST_APPEND",
          plain: "The opcode that grows the result list.",
          internals: "Appends to a hidden accumulator on a borrowed reference, avoiding a name lookup.",
        },
        {
          term: "C-level loop",
          plain: "Iteration that never re-enters the Python interpreter.",
          internals:
            "`map` with a built-in callable runs its loop in C, creating no frame per element.",
        },
        {
          term: "Nesting order",
          plain: "Leftmost `for` is the outermost loop.",
          internals: "Clauses evaluate left to right, so later clauses re-run for each earlier item.",
        },
      ],
    },
  },
  {
    id: "exceptions-tracebacks",
    title: "Exceptions & Tracebacks (Reading the Crime Scene)",
    category: "control flow",
    readMinutes: 6,
    epubsHint: "Reference: exception chaining (`__cause__`/`__context__`) and traceback objects.",
    simple: {
      intro:
        "A traceback reads bottom-up: the last line is where it broke, and everything above it is how the interpreter got there. That direction trips up almost everyone. `finally` runs whether you succeeded, failed, or bailed out via `return`, and `except Exception` without a plan is how a `KeyboardInterrupt` ends up swallowed by a retry loop.",
      analogy:
        "A traceback is a flight recorder, not a summary. The bottom entry is the crash site; the lines above are the flight path that ended there. Reading it top-down is reading the boarding pass and pretending it explains the crash.",
      pitfall:
        "Catching broadly and printing instead of re-raising: `except Exception: print('oops')` hides the actual bug and turns a one-line error into an afternoon. Catch what you can handle, and let everything else propagate.",
      codeExample: `try:
    value = int("not a number")
except ValueError as error:
    print("caught:", error)
finally:
    print("finally always runs")
`,
      expectedOutput: `caught: invalid literal for int() with base 10: 'not a number'
finally always runs
`,
    },
    deep: {
      intro:
        "An exception carries a traceback: a linked list of frames, outermost first, with `tb_next` pointing inward. Each entry records the frame, the line number, and the instruction offset. `raise ... from ...` links two of them via `__cause__`.",
      sections: [
        {
          heading: "Traceback structure",
          paragraphs: [
            "`tb_frame` is the frame the exception passed through, `tb_lineno` the source line, and `tb_next` the next inner frame. `traceback.extract_tb` walks that chain into `FrameSummary` objects.",
            "Because the chain is outermost-to-innermost, `frames[-1]` is the origin — the place the exception was actually raised.",
          ],
        },
        {
          heading: "Chaining: implicit and explicit",
          paragraphs: [
            "Raising inside an `except` block sets `__context__` automatically, which is why you see 'During handling of the above exception, another exception occurred'.",
            "`raise NewError(...) from error` sets `__cause__` and produces the cleaner 'The above exception was the direct cause' message. `from None` suppresses the chain entirely.",
          ],
        },
        {
          heading: "Cleanup guarantees",
          paragraphs: [
            "`finally` executes for normal exit, `return`, `break`, and any unhandled exception. `__exit__` in a context manager gets the same guarantee.",
            "Exception objects hold frame references, so a long-lived stored exception can pin its entire stack in memory — a real leak in retry queues that keep the last error around forever.",
          ],
        },
      ],
      codeExample: `import traceback

def level_three():
    raise RuntimeError("boom at the bottom")

def level_two():
    level_three()

def level_one():
    try:
        level_two()
    except RuntimeError as error:
        print("handled:", error)
        frames = traceback.extract_tb(error.__traceback__)
        print("frames:", len(frames))
        print("origin:", frames[-1].name)

level_one()
`,
      expectedOutput: `handled: boom at the bottom
frames: 3
origin: level_three
`,
      glossary: [
        {
          term: "Traceback",
          plain: "The record of how the interpreter reached the error.",
          internals:
            "A linked list of frames via `tb_next`, outermost first, each with `tb_frame` and `tb_lineno`.",
        },
        {
          term: "__context__",
          plain: "The exception that was already in flight.",
          internals: "Set implicitly when you raise inside an `except` block.",
        },
        {
          term: "__cause__",
          plain: "The exception you explicitly blame.",
          internals: "Set by `raise X from Y`; `from None` suppresses the printed chain.",
        },
        {
          term: "finally",
          plain: "Code that runs no matter how the block exits.",
          internals:
            "Executed on normal exit, `return`, `break`, and propagation; mirrors `__exit__` in context managers.",
        },
        {
          term: "Frame reference",
          plain: "Exceptions can keep whole functions alive.",
          internals:
            "`tb_frame` is a strong reference, so caching a caught exception can pin its entire stack.",
        },
      ],
    },
  },
  {
    id: "decorators-closures",
    title: "Decorators & Closures (Functions Wearing Functions)",
    category: "control flow",
    readMinutes: 6,
    epubsHint: "Reference: `__closure__` cells, `functools.wraps`, and the `LOAD_DEREF` opcode.",
    simple: {
      intro:
        "A closure is a function that remembers a variable from the function that created it, even after that outer function has returned. A decorator is just a function that takes a function and returns a function — `@thing` is pure sugar for `func = thing(func)`. Stack them and you get behaviour wrapped around behaviour, which is powerful and also how you end up four decorators deep wondering which one ate your `return` value.",
      analogy:
        "A decorator is a phone case. The phone still makes calls, but every interaction now goes through the case first — maybe it logs the call, maybe it blocks it. The case has to pass everything through correctly, or the phone appears broken.",
      pitfall:
        "Forgetting `functools.wraps`. Without it, the decorated function's `__name__`, docstring, and signature all become the wrapper's, which quietly breaks logging, introspection, and anything that dispatches on names.",
      codeExample: `def announce(func):
    def wrapper(*args, **kwargs):
        print(f"calling {func.__name__}")
        return func(*args, **kwargs)
    return wrapper

@announce
def add(a, b):
    return a + b

print(add(2, 3))
print(add.__name__)
`,
      expectedOutput: `calling add
5
wrapper
`,
    },
    deep: {
      intro:
        "Closures compile to cell objects: the outer function stores a value in a cell, the inner function holds a reference to that cell, and reads it with `LOAD_DEREF`. Decorators are ordinary callables applied at definition time, which is why they run once, not per call.",
      sections: [
        {
          heading: "Cells and free variables",
          paragraphs: [
            "`func.__closure__` is a tuple of cells; each `cell_contents` holds one captured value. `__code__.co_freevars` names them in order.",
            "Because the inner function references the cell rather than the value, mutating the outer variable later is visible inside — the classic late-binding gotcha with lambdas in a loop.",
          ],
        },
        {
          heading: "Decorators are just calls",
          paragraphs: [
            "`@decorator` on `def f` means `f = decorator(f)` and nothing more. It runs at import time, exactly once, which is why expensive setup belongs in the decorator body and per-call work in the wrapper.",
            "The wrapper closes over `func`, so every call routes through that cell's contents — swapping it later is possible but deeply confusing.",
          ],
        },
        {
          heading: "Preserving the wrapped signature",
          paragraphs: [
            "`functools.wraps` copies `__module__`, `__name__`, `__qualname__`, `__doc__`, and `__dict__`, and sets `__wrapped__` so `inspect.signature` can follow through.",
            "Without it, `help()` and every framework that dispatches on names will see the wrapper's identity, not the function's.",
          ],
        },
      ],
      codeExample: `import functools

def counted(func):
    @functools.wraps(func)
    def wrapper(*args, **kwargs):
        wrapper.calls += 1
        return func(*args, **kwargs)
    wrapper.calls = 0
    return wrapper

@counted
def double(n):
    return n * 2

double(2)
double(3)
print(double.calls)
print(double.__name__)

def make_adder(step):
    def add(n):
        return n + step
    return add

add_five = make_adder(5)
print(add_five(10))
print(add_five.__closure__[0].cell_contents)
`,
      expectedOutput: `2
double
15
5
`,
      glossary: [
        {
          term: "Closure",
          plain: "A function that remembers values from its creator.",
          internals:
            "The inner function holds cells in `__closure__`; names appear in `__code__.co_freevars`.",
        },
        {
          term: "Cell object",
          plain: "A box holding one captured variable.",
          internals:
            "Read via `LOAD_DEREF`; `cell_contents` exposes the value, and the variable can still be reassigned.",
        },
        {
          term: "Decorator",
          plain: "A function that wraps another function.",
          internals:
            "`@decorator` compiles to `f = decorator(f)` and runs once, at definition time.",
        },
        {
          term: "functools.wraps",
          plain: "Keeps the wrapper looking like the original.",
          internals:
            "Copies `__name__`, `__doc__`, `__module__`, and sets `__wrapped__` for `inspect`.",
        },
        {
          term: "Late binding",
          plain: "Closures capture variables, not their values.",
          internals:
            "Cells are shared, so lambdas in a loop all see the loop variable's final value.",
        },
      ],
    },
  },
];
