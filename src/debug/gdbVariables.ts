/**
 * The command `-aether-vars` for gdb: the variables of a function, written as in Aether.
 * It reads the types that `aethercc -g` describes (`DebugTypes` in aether-lang).
 */
export type Variable = { name: string; type: string; value: string; children?: Variable[] }

const PYTHON = String.raw`
import gdb

class AetherVars(gdb.MICommand):
    ITEMS, DEPTH, NODES, TEXT, SHORT = 100, 6, 3000, 2000, 120

    def __init__(self):
        super().__init__("-aether-vars")

    def invoke(self, argv):
        self.left = self.NODES
        block = gdb.selected_frame().block()
        frame = gdb.selected_frame()
        blocks = []
        while block is not None:
            blocks.append(block)
            if block.function is not None:
                break
            block = block.superblock
        found = {}
        for block in reversed(blocks):
            for s in block:
                if s.is_argument or s.is_variable:
                    found.pop(s.name, None)
                    found[s.name] = self.safe(s.name, lambda: s.value(frame), 0, str(s.type))
        return {"vars": list(found.values())}

    def safe(self, name, read, depth, type_name=""):
        try:
            value = read()
            type_name = str(value.type.name or value.type)
            type_name, text, children = self.show(value, depth)
        except (gdb.error, UnicodeError, ValueError, OverflowError) as e:
            text, children = "<" + str(e) + ">", None
        node = {"name": name, "type": type_name, "value": text}
        if children:
            node["children"] = children
        return node

    def short(self, text):
        return text if len(text) <= self.SHORT else text[:self.SHORT] + "…"

    def held(self, parts, depth):
        """The nodes for (name, reader) pairs."""
        if depth >= self.DEPTH:
            return None
        nodes = []
        for name, read in parts:
            if self.left <= 0 or len(nodes) >= self.ITEMS:
                nodes.append({"name": "…", "type": "", "value": "more"})
                break
            self.left -= 1
            nodes.append(self.safe(name, read, depth + 1))
        return nodes

    def text(self, value):
        if int(value) == 0:
            return "null"
        text = value.string("utf-8", "replace")
        if len(text) > self.TEXT:
            text = text[:self.TEXT] + "…"
        out = text.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\t", "\\t")
        return '"' + out + '"'

    def fields(self, value, depth):
        parts = [(f.name, lambda f=f: value[f]) for f in value.type.strip_typedefs().fields()]
        return self.held(parts, depth)

    def written(self, nodes, named):
        if nodes is None:
            return "…"
        return ", ".join((n["name"] + ": " if named else "") + n["value"] for n in nodes)

    def show(self, value, depth):
        named, plain = value.type, value.type.strip_typedefs()
        name = named.name or plain.name or ""
        code = plain.code
        if name == "String":
            return name, self.text(value), None
        if name.startswith("Future"):
            return name, "task", None
        if name == "Fn":
            block = gdb.block_for_pc(int(value["code"]))
            code_name = block.function.name if block and block.function else "?"
            return name, "fn" if code_name.startswith("__closure_") else "fn " + code_name, None
        if code == gdb.TYPE_CODE_PTR:
            target = plain.target().strip_typedefs()
            kind = target.name or ""
            if int(value) == 0:
                return kind or name, "null", None
            if kind.startswith("Vec<"):
                v = value.dereference()
                n, data = int(v["len"]), v["data"]
                nodes = self.held([(str(i), lambda i=i: data[i]) for i in range(min(n, self.ITEMS + 1))], depth)
                text = self.short("[" + self.written(nodes, False) + "]")
                return kind, text, nodes
            if kind.startswith("Map<"):
                v = value.dereference()
                n, keys, vals = int(v["len"]), v["keys"], v["vals"]
                def key(i):
                    return self.show(keys[i], self.DEPTH)[1]
                nodes = self.held([(key(i), lambda i=i: vals[i]) for i in range(min(n, self.ITEMS + 1))], depth)
                text = self.short("{ " + self.written(nodes, True) + " }") if n else "{}"
                return kind, text, nodes
            return name or str(named), hex(int(value)), None
        if code == gdb.TYPE_CODE_STRUCT:
            fields = plain.fields()
            if len(fields) == 2 and fields[0].name in ("tag", "ok") and not fields[1].name:
                tag = value[fields[0]]
                variant = str(tag) if fields[0].name == "tag" else ("Ok" if int(tag) else "Err")
                union = value[fields[1]]
                for f in union.type.fields():
                    if f.name != variant:
                        continue
                    holds = union[f]
                    if fields[0].name == "ok":
                        nodes = self.held([(variant, lambda: holds)], depth)
                    else:
                        nodes = self.fields(holds, depth)
                    return name, self.short(variant + "(" + self.written(nodes, False) + ")"), nodes
                return name, variant, None
            nodes = self.fields(value, depth)
            return name, self.short(name + " { " + self.written(nodes, True) + " }"), nodes
        if code == gdb.TYPE_CODE_BOOL:
            return name, "true" if int(value) else "false", None
        if code == gdb.TYPE_CODE_INT:
            return name, str(int(value)), None
        return name, str(value), None

AetherVars()
`

const base64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)))

/** One line, whatever the script holds. */
export const DEFINE_VARIABLES = `python import base64; exec(base64.b64decode('${base64(PYTHON)}').decode('utf-8'))`
