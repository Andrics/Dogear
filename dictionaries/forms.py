"""Lists which word each form of a word belongs to, such as "go" for "went".

    python3 dictionaries/forms.py <simplemma> <FrequencyWords> <folder for the lists>

The first two are copies of https://github.com/adbar/simplemma, which knows the words, and of
https://github.com/hermitdave/FrequencyWords, for common words its rules can still work out.
See .github/workflows/dictionaries.yml for the editions. `dictionaries/forms.ts` packs the lists.
"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

simplemma, frequencies, to = (Path(p).resolve() for p in sys.argv[1:4])
sys.path.insert(0, str(simplemma))

from simplemma import lemmatize  # noqa: E402
from simplemma.strategies.dictionaries.dictionary_factory import (  # noqa: E402
    DefaultDictionaryFactory,
)


def common_words(lang: str):
    folder = frequencies / "content" / "2018" / {"nb": "no"}.get(lang, lang)
    for file in folder.glob("*_50k.txt"):
        for line in file.read_text("utf8").splitlines():
            yield line.split()[0]


def make(lang: str) -> str:
    known = DefaultDictionaryFactory().get_dictionary(lang)
    seen: set[str] = set()
    lines = []
    for word in [*known, *common_words(lang)]:
        # The app stores words in lower case, so that is how they have to be asked for.
        form = word.lower().replace("’", "'")
        if form in seen or not form[0].isalpha() or any(c.isspace() or c.isdigit() for c in form):
            continue
        seen.add(form)
        base = lemmatize(form, lang=lang).lower().replace("’", "'")
        if base != form:
            lines.append(f"{form}\t{base}\n")
    (to / f"{lang}.tsv").write_text("".join(sorted(lines)), "utf8")
    return f"{lang}  {len(lines)} forms"


if __name__ == "__main__":
    to.mkdir(parents=True, exist_ok=True)
    with ProcessPoolExecutor() as pool:
        for done in pool.map(make, sys.argv[4:]):
            print(done, flush=True)
