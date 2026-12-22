#!/usr/bin/env python3
"""
새 웹소설 원고 폴더(제001화.md ~ 제100화.md 등)를 내 서재 웹사이트 포맷(data/<id>/chunk_*.json + toc.json)으로
변환하고 data/manifest.json에 등록하는 유틸리티 스크립트.

사용 예시:
  python3 scripts/build_novel.py \
    --id my-novel \
    --title "새 소설 제목" \
    --src /path/to/episodes_dir \
    --cover ./assets/cover-my-novel.png \
    --badge "연재중" \
    --tagline "한 줄 소개" \
    --accent cyan
"""
import argparse
import json
import os
import re

REPO_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    p = argparse.ArgumentParser(description="Convert markdown episodes into reader chunks and register in manifest.json")
    p.add_argument("--id", required=True, help="Unique edition/novel folder ID under data/")
    p.add_argument("--title", required=True, help="Novel display title")
    p.add_argument("--src", required=True, help="Directory containing 제001화.md ... files")
    p.add_argument("--cover", default="./assets/cover.jpg", help="Relative path to cover image")
    p.add_argument("--badge", default="NEW", help="Badge label on bookshelf card")
    p.add_argument("--tagline", default="", help="Short tagline")
    p.add_argument("--accent", default="cyan", choices=["cyan", "crimson"])
    p.add_argument("--roadmap", default="", help="Optional path to roadmap markdown file")
    p.add_argument("--chunk-size", type=int, default=10)
    args = p.parse_args()

    files = []
    for name in sorted(os.listdir(args.src)):
        m = re.match(r"제(\d+)화\.md$", name)
        if m:
            files.append((int(m.group(1)), os.path.join(args.src, name)))
    files.sort(key=lambda x: x[0])
    if not files:
        raise SystemExit(f"No 제NNN화.md files found in {args.src}")

    out_dir = os.path.join(REPO_DIR, "data", args.id)
    os.makedirs(out_dir, exist_ok=True)

    chunks = {}
    episodes_toc = []
    total_chars = 0
    for idx, (ep_num, fpath) in enumerate(files):
        raw = open(fpath, encoding="utf-8").read().strip()
        lines = raw.splitlines()
        if lines and re.match(r"^제\s*\d+\s*화\s*$", lines[0].strip()):
            lines = lines[1:]
        while lines and not lines[0].strip():
            lines = lines[1:]
        body = "\n".join(l.rstrip() for l in lines).strip()
        chars = len(body)
        total_chars += chars

        c_idx = (idx // args.chunk_size) + 1
        ep_obj = {
            "num": ep_num,
            "title": f"제{ep_num}화",
            "subtitle": "",
            "tag": "",
            "chars": chars,
            "body": body,
        }
        chunks.setdefault(c_idx, {})[str(ep_num)] = ep_obj
        episodes_toc.append({
            "num": ep_num,
            "title": ep_obj["title"],
            "subtitle": ep_obj["subtitle"],
            "tag": ep_obj["tag"],
            "chars": chars,
            "chunk": c_idx,
        })

    for c_idx, c_data in chunks.items():
        with open(os.path.join(out_dir, f"chunk_{c_idx:02d}.json"), "w", encoding="utf-8") as f:
            json.dump(c_data, f, ensure_ascii=False, separators=(",", ":"))

    plot_md = open(args.roadmap, encoding="utf-8").read() if args.roadmap and os.path.exists(args.roadmap) else ""
    with open(os.path.join(out_dir, "toc.json"), "w", encoding="utf-8") as f:
        json.dump({"arcs": [], "episodes": episodes_toc, "plotMarkdown": plot_md}, f, ensure_ascii=False, separators=(",", ":"))

    manifest_path = os.path.join(REPO_DIR, "data", "manifest.json")
    manifest = json.load(open(manifest_path, encoding="utf-8"))
    novels = [n for n in manifest.get("novels", []) if n["id"] != args.id]
    start_ep, end_ep = files[0][0], files[-1][0]
    new_novel = {
        "id": args.id,
        "title": args.title,
        "titleHtml": f"<span>{args.title}</span>",
        "englishTitle": args.id.upper(),
        "accent": args.accent,
        "cover": args.cover,
        "badge": args.badge,
        "shortMeta": f"{start_ep}~{end_ep}화 · {total_chars / 10000:.1f}만 자",
        "tags": [{"text": f"{len(files)}화 수록", "cls": "tag-cyan" if args.accent == "cyan" else "tag-crimson"}],
        "searchPlaceholder": "회차 번호나 키워드 검색",
        "editions": [{
            "id": args.id,
            "name": f"{args.title} ({start_ep}~{end_ep}화)",
            "shortName": args.title,
            "badge": args.badge,
            "tagline": args.tagline,
            "status": f"{start_ep}~{end_ep}화 수록 ({len(files)}편)",
            "episodeCount": len(files),
            "startEpisode": start_ep,
            "totalChars": total_chars,
            "chunkSize": args.chunk_size,
        }],
    }
    manifest["novels"] = [new_novel] + novels
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)

    print(f"Registered '{args.title}' ({len(files)} eps, {total_chars} chars) -> data/{args.id}/")


if __name__ == "__main__":
    main()
