# Story guide generator

Regenerates `STORY-TEST-GUIDE.pdf` (one level up) from `content.py` (the chapters and steps), `lib.py` (styles, helpers) and `img/` (screenshots).

```powershell
cd D:\STYL07\app\docs\story-guide
python build.py        # needs Python with pypdf and reportlab, and Google Chrome (used to print the HTML to PDF)
```

The numbers in the guide come from a real rehearsal of the story on the live system (all four roles and Tally). If the program's screens or numbers change, re-run the rehearsal, update `content.py` and the screenshots in `img/`, and rebuild.
