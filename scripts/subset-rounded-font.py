"""Build the offline Simplified Chinese WOFF2 assets from Resource Han Rounded v0.990.

See docs/design-system.md for the source archive, hash and tool versions.
"""
from pathlib import Path
import argparse

from fontTools import subset
from fontTools.ttLib import TTFont


def included_codepoints() -> set[int]:
    points = set()
    for lead in range(0xA1, 0xF8):
        for trail in range(0xA1, 0xFF):
            try:
                points.add(ord(bytes((lead, trail)).decode("gb2312")))
            except UnicodeDecodeError:
                continue
    for start, end in ((0x2000, 0x206F), (0x3000, 0x303F), (0xFE30, 0xFE4F), (0xFF00, 0xFFEF)):
        points.update(range(start, end + 1))
    return points


def build(source: Path, output: Path) -> None:
    family = "Zhijian Rounded SC"
    style = "Regular"
    postscript = "ZhijianRoundedSC-Regular"
    options = subset.Options()
    # Keep font attribution and license records as well as the ordinary family names.
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    with TTFont(source, recalcTimestamp=False) as font:
        names = {
            1: family, 2: style, 3: f"{postscript};0.990;GB2312",
            4: f"{family} {style}", 6: postscript, 16: family, 17: style,
            18: f"{family} {style}", 21: family, 22: style, 25: "ZhijianRoundedSC",
        }
        for record in font["name"].names:
            if record.nameID in names:
                record.string = names[record.nameID]
        subsetter = subset.Subsetter(options=options)
        subsetter.populate(unicodes=included_codepoints())
        subsetter.subset(font)
        font.flavor = "woff2"
        font.save(output)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="directory containing the original upstream TTF files")
    args = parser.parse_args()
    destination = Path(__file__).resolve().parents[1] / "src" / "ui" / "fonts"
    build(args.source / "ResourceHanRoundedCN-Regular.ttf", destination / "zhijian-rounded-sc-regular.woff2")


if __name__ == "__main__":
    main()
