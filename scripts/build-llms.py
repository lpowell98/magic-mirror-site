#!/usr/bin/env python3
"""Build public/llms-full.txt: the plain text of every public page in one file, for AI search tools.

Reads the <main> part of each page listed in public/sitemap.xml (so it covers the same pages as the
sitemap, in the same order) and turns it into Markdown-style plain text: headings, paragraphs,
lists, FAQ questions and answers, and review quotes. Images, forms, scripts and booking widgets are
left out. Runs on every deploy after build-events.py and build-sitemap.py (see
.github/workflows/deploy.yml), so new event prints and page edits show up automatically.

public/llms.txt (the short summary with page links) is written by hand.
"""
import html, re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUB = ROOT / "public"
SITE = "https://www.magicmirrorrentalservices.com"
OUT = PUB / "llms-full.txt"

SKIP_TAGS = {"script", "style", "noscript", "iframe", "form", "svg", "button", "template", "select", "textarea", "label"}
BLOCK = {"p", "div", "section", "article", "header", "footer", "li", "ul", "ol", "h1", "h2", "h3", "h4",
         "h5", "h6", "blockquote", "details", "summary", "figure", "figcaption", "table", "tr", "dl", "dt", "dd", "br"}
INLINE = {"a", "span", "strong", "b", "em", "small"}   # a space keeps "Deposit<b>$250</b>" readable


class Text(HTMLParser):
    """Collect readable text from a page's <main>, one block per line."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.lines, self.buf = [], []
        self.skip = 0          # inside a tag we ignore
        self.hidden = 0        # inside aria-hidden content
        self.stack = []        # open tags we track for hidden/skip depth
        self.prefix = ""

    def flush(self):
        text = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        text = re.sub(r" ([.,;:!?)])", r"\1", text)   # "the FAQ ." -> "the FAQ."
        self.buf = []
        if text:
            self.lines.append(self.prefix + text)
        self.prefix = ""

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("br", "img", "input", "source", "meta", "link", "hr"):
            if tag == "br":
                self.buf.append(" ")
            # gallery prints: the photo's description names the event, e.g. "... from Alla and Ibrahim's wedding, May 2026"
            if tag == "img" and not self.skip and any(t == "li" and "print" in c for t, _, c in self.stack):
                alt = re.sub(r"^Magic Mirror photo booth print (from|for) ", "", a.get("alt") or "")
                self.buf.append(alt[:1].upper() + alt[1:])
            return
        cls = (a.get("class") or "").split()
        hide = (tag in SKIP_TAGS or a.get("aria-hidden") == "true"
                or (tag == "a" and "btn" in cls)            # call-to-action buttons
                or "q-count" in cls or "quote-nav" in cls   # carousel controls
                or "table-hint" in cls                      # gallery "hover over a print" tip
                or "hidden" in cls or "hidden" in a)        # booking app steps, shown only after a click
        self.stack.append((tag, hide, cls))
        if hide:
            self.skip += 1
            return
        if self.skip:
            return
        if tag in BLOCK:
            self.flush()
            if tag in ("h1", "h2", "h3", "h4"):
                self.prefix = "#" * (int(tag[1]) + 1) + " "   # page title is "##" under the page's "#" line
            elif tag == "li":
                self.prefix = "- "
            elif tag == "summary":
                self.prefix = "Q: "
            elif tag == "blockquote":
                self.prefix = "> "
        elif tag in INLINE:
            self.buf.append(" ")

    def handle_endtag(self, tag):
        # pop to the matching tag (HTML here is well formed; this just keeps depth honest)
        while self.stack:
            t, hide, _ = self.stack.pop()
            if hide:
                self.skip -= 1
            if t == tag:
                break
        if not self.skip and tag in BLOCK:
            self.flush()
        elif not self.skip and tag in INLINE:
            self.buf.append(" ")

    def handle_data(self, data):
        if not self.skip:
            self.buf.append(data)


def page_text(path):
    src = path.read_text(encoding="utf-8")
    m = re.search(r"<main\b[^>]*>(.*?)</main>", src, re.S)
    if not m:
        return None, []
    body = m.group(1)
    # FAQ items: drop the decorative "Q" badge so questions read cleanly
    body = re.sub(r'<span class="q">Q</span>', "", body)
    p = Text()
    p.feed(body)
    p.flush()
    title = re.search(r"<title>(.*?)</title>", src, re.S)
    desc = re.search(r'<meta name="description" content="([^"]*)"', src)
    lines, out = p.lines, []
    for line in lines:
        if line.startswith("- ") and line[2:].strip() in ("", "‹", "›"):
            continue
        if re.fullmatch(r"\d+ / \d+", line):    # carousel counters
            continue
        if out and out[-1] == line:     # repeated text (e.g. a print and its caption) once is enough
            continue
        out.append(line)
    return (html.unescape(title.group(1)).strip() if title else path.parent.name,
            html.unescape(desc.group(1)) if desc else ""), out


def main():
    urls = re.findall(r"<loc>([^<]+)</loc>", (PUB / "sitemap.xml").read_text(encoding="utf-8"))
    parts = [
        "# Magic Mirror Rental Services: full site text",
        "",
        f"> The plain text of every page on {SITE}, one section per page, rebuilt on every site update. "
        f"For a short summary with links, see {SITE}/llms.txt.",
        "",
    ]
    count = 0
    for url in urls:
        rel = url[len(SITE):].strip("/")
        f = PUB / rel / "index.html" if rel else PUB / "index.html"
        if not f.exists():
            continue
        (title, desc), lines = page_text(f)
        if not lines:
            continue
        count += 1
        parts += ["", "---", "", f"# {title}", "", f"URL: {url}"]
        if desc:
            parts.append(f"Summary: {desc}")
        prev_list = False
        for line in lines:
            is_list = line.startswith("- ")
            is_head = line.startswith("#")
            if is_head or not (is_list and prev_list):
                parts.append("")
            parts.append(line)
            prev_list = is_list
    text = "\n".join(parts).strip() + "\n"
    old = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
    OUT.write_text(text, encoding="utf-8")
    print(f"llms-full.txt: {count} pages, {len(text):,} characters" + (", updated" if text != old else ", no change"))


if __name__ == "__main__":
    main()
