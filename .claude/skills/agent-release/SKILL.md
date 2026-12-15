---
name: agent-release
description: Windows agentining yangi versiyasini chiqarish — versiyani oshirish, commit, publish.sh bilan yig'ish va prod serverga yuklash, shunda klub egasi panelda bitta tugma bilan barcha kompyuterlarni yangilaydi. "Agent relizini chiqar", "agentga yangilanish chiqar", "agentni yangila" deganda ishlat.
---

# Agent relizi

Maqsad: agentdagi o'zgarishlar prod serverga chiqsin va admin panel → Sozlamalar → «Agentlar versiyasi» → «Yangilash» tugmasi bilan klubdagi barcha PC'larga o'rnatilsin.

## Qadamlar

1. **Tekshiruv.** `git status` — agentga tegishli o'zgarishlar bormi (`apps/agent/**`). Hech narsa o'zgarmagan bo'lsa, buni ayt va to'xta. Boshqa sessiyaning commit qilinmagan fayllarini commitga qo'shma.
2. **Versiya.** `apps/agent/Directory.Build.props` dagi `<Version>` ning patch raqamini oshir (0.1.16 → 0.1.17). Foydalanuvchi boshqa versiya aytgan bo'lsa, o'shani qo'y.
3. **Sinov.** `export PATH="$HOME/.dotnet:$PATH"`, so'ng `dotnet build apps/agent/ClubPass.Agent.sln` va `dotnet test apps/agent/tests/ClubPass.Core.Tests`. Yiqilsa — to'xta va natijani ko'rsat.
4. **Commit.** Agentga tegishli fayllar + versiya, Conventional Commits, o'zbekcha (`feat(pc): … agent 0.1.N` yoki `chore(agent): 0.1.N — …`). Push qilma (faqat foydalanuvchi aytsa).
5. **Yig'ish.** `installer/ffmpeg/` yo'q, shuning uchun ffmpeg.exe ni avvalgi yig'ilmadan scratchpad'ga nusxala, keyin: `FFMPEG_EXE=<nusxa> apps/agent/installer/publish.sh x64` (background, ~2–5 daqiqa). Keyin tekshir: `publish/ClubPassAgent-win-x64.zip.json` da yangi versiya; `strings` bilan `src/ClubPass.Shell/obj/Release/net8.0-windows/win-x64/ClubPass.Shell.dll` (yoki Service) ichida yangi kod nomlari borligini ko'r.
6. **Prod (ruxsat bilan).** Avval aniq so'ra: "ssh otabek, /srv/clubpass/agent ga 0.1.N arxivini yuklaymi?". Ruxsatdan keyin:
   - `scp` → `ClubPassAgent-win-x64.zip.uploading` va `ClubPass-ulash.exe.uploading`;
   - serverda sha256 lokal bilan mosligini tekshir (mos kelmasa — to'xta);
   - eskilarini `.zip.<eski>.bak`, `.zip.json.<eski>.bak`, `ClubPass-ulash.exe.<eski>.bak` qilib nusxala;
   - `mv` bilan almashtir va `printf '{"version":"0.1.N"}\n' > ClubPassAgent-win-x64.zip.json`.
   API restart shart emas (versiya/sha256 mtime bo'yicha keshlanadi).
7. **Hisobot (qisqa, o'zbekcha).** Versiya, commit, serverdagi sha256, va foydalanuvchiga qadam: panel → Sozlamalar → «Agentlar versiyasi» → «Yangilash». Agent faol sessiya yoki texnik rejim tugashini kutib o'rnatadi; o'chiq PC'lar yoqilganda yangilanadi. 0.1.4 va eskisi avtomatik yangilanmaydi. Windows'da tekshirilmaganini aytib o't.
