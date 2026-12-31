# NanoSizer — قياس الجسيمات النانوية من صورة مجهرية
# NanoSizer — particle sizing from a micrograph

أداة تعمل كلها داخل المتصفح: تفتحين صورة `TEM` أو `SEM`، تعايرين شريط المقياس، فتكشف الأداة
الجسيمات وتقيس قطر كل واحد وترسم التوزيع. لا خادم، ولا رفع للصورة، ولا شيء يُثبَّت.
ستة ملفات فقط تُرفع كما هي إلى `GitHub Pages`.

A tool that runs entirely in the browser: load a `TEM` or `SEM` image, calibrate on the scale
bar, and the tool detects the particles, measures each one, and plots the distribution. No
server, no upload, nothing to install. Six files, uploaded to `GitHub Pages` as they are.

**الملفات / Files:** `index.html` · `style.css` · `app.js` · `engine.js` · `autobar.js` · `ocr.js` ·
`calibrate.js` · `compare.js` · `i18n.js` · `valid.js` · `manifest.webmanifest` · `sw.js` · icons ·
`test.html` (bench) · `README.md`

---

## العربية

### كيف تستخدمينها
1. **الصور** — اسحبي صورة أو أكثر (حتى أربع للمقارنة). `PNG` أو `JPG` أو `TIFF`.
2. **المعايرة** — ارسمي خطاً فوق شريط المقياس من طرفه إلى طرفه، واكتبي طوله المطبوع.
   زر «اكتشاف الشريط تلقائياً» يقترح شريطاً وطوله؛ **الرسم اليدوي هو المرجع دائماً**،
   والاكتشاف اقتراح تؤكّدينه. قبل المعايرة لا تُعرض أي قياسات بالنانومتر.
3. **الكشف** — اضغطي «كشف الجسيمات»، أو «تشغيل على كل الصور» لدفعة واحدة.
4. **النتائج** — متوسط، انحراف معياري، `CV`، `PDI`، `d10/d50/d90`، `Feret`، مدرّج توزيع مع
   منحنى لوغاريتمي طبيعي، وجدول بكل جسيم.
5. **التصدير** — `CSV` لكل الجسيمات، أو «تقرير PDF» جاهز للطباعة فيه الصورة والتوزيع والإحصاءات.
6. **المقارنة** — الصور الأربع جنباً إلى جنب بنفس الأرقام.
7. **Nano Atlas** — زر ينقل متوسط القطر إلى صفحة `Nano Atlas`.

### ما معنى الأرقام
- **القطر المكافئ (`d`)** — قطر الدائرة التي لها نفس مساحة الجسيم: `d = 2√(A/π)`.
- **`Feret`** — أطول مسافة بين نقطتين على المحيط، أقرب إلى ما تقيسه الطريقة اليدوية في الأوراق
  (أكبر من القطر المكافئ بنحو 8–12%). عند المقارنة بورقة علمية، جرّبي `Feret` أولاً.
- **`PDI`** — `(الانحراف/المتوسط)²`، وهو تعريف `DLS`، وليس مؤشراً على جودة العينة وحدها.
- **`d10/d50/d90`** — القيم التي يقع تحتها 10% و50% و90% من الجسيمات.

### ما الجديد في هذا البناء

- **كاشف شريط المقياس صار يجد الشريط نفسه** — الشريط مستقيم، صلب، ثابت السماكة، وفي زاوية أو شريط تعليق، وبجانبه رقم مطبوع. الكاشف الجديد يبحث عن النص أولاً (على التدرّج الرمادي، وبالقطبين)، ثم يرجّح الشريط الذي بجانبه رقم، ويستبعد خطوط الإطار. على عشر لوحات منشورة من Nanomaterials 2024: وجد الشريط في 8 من 10، وقرأ الرقم في 1 من 10. وعلى 13 صورة SEM من ويكيميديا كومنز: وجد الشريط في 1 من 13. المجموع 9 من 23، وكان صفراً من 23 في الجولة السابقة.
- **نموذج الشكل للجسيمات المتداخلة** — دائرة نصف قطرها من الميدان نفسه تُلائم حدود الجسم: كل نقطة على المحيط تصوّت لمركز القوس الذي تنتمي إليه، فتُوجد المراكز حيث لا ترى خريطة المسافة رقبة. يُقبل النموذج فقط إذا أعاد اتحاد الدوائر رسم الجسم (تقاطع/اتحاد ≥ 0.92، ولا فجوة أعمق من 0.34 من نصف القطر)، وهو ما يمنع تحويل جسيم مستطيل إلى سلسلة دوائر. العينات المتكتلة: 100 جسيم أولي 48 ← 54، و120 جسيمًا 56 ← 60، وجزر متلبدة 250: 109 ← 110، و150: 109 ← 109، وكلها ما زالت مرفوضة.
- **CLAHE قبل العتبة، خياراً مطفأً** — قيس على حالة التباين الضعيف وعلى كل حالة أخرى: يزيل انحياز التباين الضعيف (+0.085 ← −0.07 nm) لكنه يضيف +0.24 إلى +1.05 nm على الحالات النظيفة، ويرفع انحياز 9 بكسل من +0.30 إلى +0.52 nm. لذلك يبقى مطفأً افتراضياً.
- **سطح الإضاءة المُلامَس عبر البلاطات** — بدل وسيط البلاطات ثم الاستيفاء الخطي، يُلائم سطح تربيعي مُقلَّم على كل البلاطات، فبلاطة سيئة لا تحني السطح. الإطار الفاتح الكثيف مع تدرّج: 145 ← 152 من 200، وRMSE 1.66 ← 1.51. ولم يُغلق الحالة، والسبب مُقاس: 22 من 200 جسيم يقع حيث خلفية الصورة عند سقف 8 بت (تباين أقل من 4 مستويات)، ولو أُعطي الكاشف الخلفية الحقيقية لوجد 148 فقط.
- **مقياس الفصل** — صفوف من ثلاثة جسيمات على مسافة مركزية مضبوطة: عند 1.4 و1.2 و1.0 قطر تُوجد كلها (162/162، 189/189، 216/216)؛ وعند 0.8 قطر لا يُبلَّغ عن شيء لأن الحارس لا يرى دليل شكل كافياً؛ وعند 0.6 قطر 146 من 243. وفي اختبار «120 جسيمًا متكتلًا» متوسط المسافة بين الجارين 5.32 بكسل = 0.44 قطر، وهو داخل المنطقة التي لا يفصلها المحيط.

### دقة الأداة — أرقام من هذا البناء

على صور اصطناعية بقطر معروف بالضبط (تمويه + ضجيج + شريط مقياس مرسوم داخل الصورة، فيمرّ بنفس مسار المعايرة). الأرقام من `engine.js` نفسه الذي يعمل في المتصفح، وتُعاد من `test.html`. الجدول الأول بنفس إعداد الجولة الأولى (بلا تصحيح خلفية) حتى تبقى المقارنة ممكنة:

| الحالة | العدد الحقيقي | المكتشف | خطأ الجسيم | RMSE | المقاس ← الحقيقي |
|---|---|---|---|---|---|
| 13 nm clean | 70 | 70 | −0.00 nm | 0.07 | 12.90 ← 12.90 |
| 13 nm realistic | 70 | 70 | +0.07 nm | 0.10 | 12.97 ← 12.90 |
| 5 nm | 80 | 80 | +0.05 nm | 0.06 | 5.09 ← 5.04 |
| 25 nm | 55 | 55 | −0.13 nm | 0.16 | 24.87 ← 25.00 |
| 60 nm | 30 | 30 | −0.36 nm | 0.41 | 59.64 ← 60.00 |
| bright SEM | 45 | 45 | +0.21 nm | 0.33 | 60.21 ← 60.00 |
| touching | 90 | 90 | +0.08 nm | 0.18 | 11.75 ← 11.67 |
| low contrast | 60 | 60 | +0.09 nm | 0.17 | 12.99 ← 12.90 |

**نفس الحالات الثماني بالإعداد الافتراضي (سطح كثير الحدود، يُلائم على بكسلات الخلفية وحدها حين تغطي الجسيمات أقل من 30% من الإطار):** كلها ناجحة، والخطأ بين −0.36 و+0.21 نانومتر، و`RMSE` بين 0.06 و0.32. الجسيمات الفاتحة على خلفية غامقة: `RMSE` 0.32 بدل 0.55 في النسخة السابقة، وخطؤها المتوسط +0.21 نانومتر — وهو نفس ما تقرأه الصورة بلا تصحيح، أي أن الانحناء الذي كان يلغي الخطأ بالخطأ اختفى.

| الحالة | المكتشف | خطأ الجسيم | RMSE |
|---|---|---|---|
| 13 nm clean | 70 | +0.00 nm | 0.07 |
| 13 nm realistic | 70 | +0.07 nm | 0.10 |
| 5 nm | 80 | +0.05 nm | 0.06 |
| 25 nm | 55 | −0.13 nm | 0.15 |
| 60 nm | 30 | −0.36 nm | 0.41 |
| bright SEM | 45 | +0.21 nm | 0.32 |
| touching | 90 | +0.08 nm | 0.18 |
| low contrast | 60 | +0.04 nm | 0.16 |

**فصل الجسيمات المتلامسة** — نفس الصور، مرة والفصل مشغّل ومرة مطفأ:

| الحالة | العدد الحقيقي | مشغّل | مطفأ | قطع من التكتل | خطأ القطعة |
|---|---|---|---|---|---|
| touching, 90 | 90 | 90 | 72 | 18 | +0.07 nm |
| dense, 140 | 140 | 140 | 115 | 26 | +0.05 nm |
| dense, 200 | 200 | 200 | 115 | 87 | +0.05 nm |
| overlapping, 120 | 120 | 120 | 78 | 43 | −0.03 nm |
| control: none touching | 60 | 60 | 60 | 0 | +0.01 nm |

القطعة المقتطعة من تكتل تُقاس بنصف القطر المرسوم داخل التكتل، والقطع لا يقصّره، فتقرأ +0.04 إلى +0.21 نانومتر فوق الحقيقة. النسخة السابقة قالت إنها تقرأ أقصر بـ0.16–0.48 نانومتر؛ ذلك الرقم جاء من إعداد في صفحة التحقق لا تستخدمه الواجهة، والجدول الآن يقيس الإعداد الذي تستخدمه.

**العينات المتكتلة** — هل تُرفض؟

| الحالة | العدد الحقيقي | المكتشف | مساحة في تكتلات | جسيمات لم تُفصل | القرار |
|---|---|---|---|---|---|
| متكتل، 100 جسيم أولي | 100 | 48 | 79% | 22% | مرفوض |
| متكتل، 120 | 120 | 56 | 94% | 19% | مرفوض |
| جزر متلبدة، 250 | 250 | 109 | 77% | 26% | مرفوض |
| جزر متلبدة، 150 | 150 | 109 | 77% | 15% | مرفوض |

**الدقة المنخفضة** — نفس الصورة بأحجام جسيمات مختلفة. الخطأ مقاس والحد مطفأ، حتى يبقى حجم المشكلة ظاهرًا:

| الحالة | وسيط القطر | المكتشف | خطأ الجسيم | RMSE | بالإعداد الافتراضي |
|---|---|---|---|---|---|
| 16 px particles | 16.0 px | 80 | −0.01 nm | 0.07 | يُقاس |
| 9 px particles | 9.4 px | 80 | +0.30 nm | 0.31 | مرفوض |
| 7 px particles | 7.5 px | 80 | +0.43 nm | 0.44 | مرفوض |

**قراءة شريط المقياس (OCR):** 23 حالة، **23 قراءة مطابقة تماماً، صفر مرفوضة، صفر قراءة غلط مقبولة**.

**تصحيح الإضاءة** (تدرّج قوي): بلا تصحيح، 32 من 55 مطابقة، خطأ +1.06 nm و`RMSE` 2.07؛ بسطح كثير الحدود، 55 من 55، −0.08 nm و`RMSE` 0.14؛ بـ`Otsu` محلي 52 مطابقة، +0.22/0.67؛ و`Top-hat` يفشل (25 جسمًا، واحد فقط طابق جسيمًا) — مذكور كما هو، ولهذا صار موسوماً غير موصى به.

**الشكل:** نسبة الطول/العرض الحقيقية ← المقاسة: 1.00 ← 0.980، 0.80 ← 0.796، 0.60 ← 0.596، 0.45 ← 0.450. و`Sphericity`: 1.000، 0.899، 0.785، 0.678.

**Bland-Altman:** 40 زوجاً بفرق معروف 0.40 وانحراف 1.20؛ الأداة أعطت 0.29 و1.23، وحدود −2.12 إلى +2.70، و100% داخل الحدود، وميل 0.016.

**الدفعة:** ست صور، 270 جسيماً، جدول واحد و`CSV` واحد.

### صور حقيقية من أوراق منشورة

ست لوحات من ورقتين مفتوحتين (CC BY)، كل واحدة بشريط مقياس مطبوع وتوزيع حجم مذكور رقميًا. الشريط قيس على المطبوع وأُدخل في الست كلها، لأن كاشف الشريط التلقائي اختار خط إطار في 23 لوحة منشورة من 23.

| الصورة | الشريط | المنشور | المقاس | الفرق |
|---|---|---|---|---|
| Nanomaterials 2024, Fig 2A | 200 nm على 34 px (أُدخل) | 91.72 nm | 85.30 ± 14.69 (n = 143) ثم مرفوض | −6.4% |
| Nanomaterials 2024, Fig 2B | 200 nm على 41 px (أُدخل) | 81.85 nm | فشل (الإطار عُدّ جسيمًا بنسبة 97%) | — |
| Nanomaterials 2024, Fig 2D | 200 nm على 34 px (أُدخل) | 55.42 nm | 52.43 ± 9.47 (n = 128) ثم مرفوض (8.9 px) | −5.4% |
| Nanomaterials 2024, Fig 2F | 200 nm على 35 px (أُدخل) | 31.96 nm | 37.98 ± 7.01 (n = 69) ثم مرفوض (6.5 px) | +18.8% |
| Molecules 2021, Fig 2A | 50 nm على 39 px (أُدخل) | 54 nm (σ 11%) | جسمان فقط: التكتلات المسامية تُدمج | — |
| Molecules 2021, Fig 2B | 50 nm على 35 px (أُدخل) | 73 nm (σ 16%) | 61.56 ± 14.02 (n = 16) ثم مرفوض | −15.7% |

المصدران: https://pmc.ncbi.nlm.nih.gov/articles/PMC11478073/ وhttps://pmc.ncbi.nlm.nih.gov/articles/PMC8304748/. الصور نفسها غير مرفقة في الحزمة.

**ما يثبته هذا وما لا يثبته:** يثبت أن السلسلة تعمل على صور لم تصنعها الأداة، وأن أربع لوحات قيست داخل 6–19% من قيمة ورقتها قبل أن يرفضها حاجز التكتل. ولا يثبت دقة على عينة عشوائية: كلها سيليكا أو سيليكا مسامية، وأربع منها من ورقة واحدة. ولم تُقَس عينة من عينات هنا بعد.

### ما تفشل فيه الأداة فعلاً

1. **الجسيمات المتساوية المتداخلة بشدة** — خريطة المسافة لا ترى رقبة بين جسمين متداخلين، فتُقاس التكتلات كجسيمات واحدة أو تُرفض. الاختبار يجد 60 من 120 بعد نموذج الشكل.
2. **حاجز التكتل يرفض صورًا يقيسها جيدًا** — لوحة Nanomaterials 2024 Fig 2A تخرج −6.4% ثم تُرفض؛ ولا واحدة من الإشارات الثلاث المجرَّبة (تغطية الحقل المقطَّع، ونسبة ما يلمس الحدود، وتشتّت المساحات) تفصلها عن تكتل حقيقي. الحل الحالي هو مربّع التجاوز.
3. **جسيمات أقل من ~12 بكسل** — تُقرأ أكبر من حقيقتها (+0.30 nm عند 9 px، +0.43 عند 7 px)؛ الأداة ترفض قياسها.
4. **التباين الضعيف والإطار الفاتح الكثيف مع تدرّج** — الأول ينتج أجسامًا عابثة، والثاني يستعيد 145 من 200.
5. **المعايرة** — أكبر مصدر خطأ: شريط أطول بـ 5% يجعل كل الأقطار أصغر بـ 5%.
6. **قراءة الشريط** — 23 من 23 على الأسماء الاصطناعية، و9 من 23 على لوحات منشورة: الشريط نفسه يُوجد، والرقم المطبوع يُقرأ في واحدة فقط.
7. **القياس ثنائي الأبعاد** — كل الأرقام على الإسقاط، وليست حجماً في الفراغ.

---

## English

### How to use it
1. **Images** — drop one or more (up to four for comparison). `PNG`, `JPG` or `TIFF`.
2. **Calibration** — draw a line over the scale bar, end to end, and type its printed length.
   "Find the scale bar" suggests a bar and its length; **the manual line is always authoritative**
   and the suggestion has to be confirmed. Nothing is reported in `nm` before this step.
3. **Detection** — press Detect, or "Run on every image" for a batch.
4. **Results** — mean, SD, `CV`, `PDI`, `d10/d50/d90`, `Feret`, a histogram with a lognormal fit,
   and a per-particle table.
5. **Export** — `CSV` of every particle, or a print-ready `PDF` report with the image, the
   overlay, the distribution and the statistics.
6. **Comparison** — up to four images side by side with the same numbers.
7. **Nano Atlas** — carries the mean diameter to `Nano Atlas`.

### What the numbers mean
- **Equivalent diameter (`d`)** — the circle with the particle's area: `d = 2√(A/π)`.
- **`Feret`** — the longest distance across the outline, closer to manual methods in papers
  (8–12% larger than the equivalent diameter). Comparing to a paper, try `Feret` first.
- **`PDI`** — `(SD/mean)²`, the `DLS` definition, not a verdict on the sample.
- **`d10/d50/d90`** — the values below which 10%, 50% and 90% of the particles fall.

### What is new in this build

- **The scale-bar detector now finds the bar itself.** A bar is straight, solid, of constant thickness, sits in a corner or an annotation strip, and has its value printed beside it. The new finder looks for the printed label first (on the grayscale, in both polarities), then prefers the bar that has one, and rejects anything on the frame. On ten published panels from Nanomaterials 2024 it found the bar on 8 of 10 and read the printed value on 1 of 10; on 13 SEM images from Wikimedia Commons it found the bar on 1 of 13. Nine of 23 in total, against none of 23 in the previous build.
- **A shape model for overlapping particles.** A disc of the field's own radius is fitted to each blob's outline: every boundary point votes for the centre of the arc it belongs to, so centres are found where the distance map sees no neck. The fit is accepted only when the union of the fitted discs reproduces the blob (intersection over union at least 0.92, and no gap deeper than 0.34 of a radius), which is what stops an elongated particle being turned into a chain of discs. Clumped samples: 100 primaries 48 to 54, 120 primaries 56 to 60, sintered islands 250: 109 to 110 and 150: 109 to 109, all still refused.
- **CLAHE before thresholding, as an option, off by default.** Measured on the low-contrast case and on every other case: it removes the low-contrast bias (+0.085 to -0.07 nm) but adds +0.24 to +1.05 nm on the clean cases and raises the 9 px bias from +0.30 to +0.52 nm, so it is not the default.
- **A fitted illumination surface across the tiles.** Instead of the median of the tile grid followed by bilinear interpolation, one trimmed quadratic surface is fitted to all the tiles, so a bad tile cannot bend the estimate. Dense bright frame with a gradient: 145 to 152 of 200, RMSE 1.66 to 1.51. It does not close the case, and the reason is measured: 22 of the 200 particles sit where the background is already at the 8-bit ceiling (under four grey levels of contrast), and handing the detector the true background still finds 148.
- **A separation curve.** Rows of three particles at a fixed centre distance: at 1.4, 1.2 and 1.0 diameters every particle is found (162/162, 189/189, 216/216); at 0.8 diameters nothing is reported, because the guard sees too little shape evidence; at 0.6 diameters 146 of 243. The "clumped, 120" bench image has a mean nearest-neighbour distance of 5.32 px, 0.44 of a diameter, which is inside the zone the outline cannot separate.

### Measured accuracy — numbers from this build

Synthetic images with exactly known diameters (blur, noise, and a scale bar drawn inside the image so it goes through the same calibration path). The numbers come from the shipped `engine.js` and can be reproduced from `test.html`. The first table keeps the round-1 setting (no background correction) so the comparison stays possible:

| Case | True count | Found | Particle error | RMSE | Measured → true (nm) |
|---|---|---|---|---|---|
| 13 nm clean | 70 | 70 | −0.00 nm | 0.07 | 12.90 → 12.90 |
| 13 nm realistic | 70 | 70 | +0.07 nm | 0.10 | 12.97 → 12.90 |
| 5 nm | 80 | 80 | +0.05 nm | 0.06 | 5.09 → 5.04 |
| 25 nm | 55 | 55 | −0.13 nm | 0.16 | 24.87 → 25.00 |
| 60 nm | 30 | 30 | −0.36 nm | 0.41 | 59.64 → 60.00 |
| bright SEM | 45 | 45 | +0.21 nm | 0.33 | 60.21 → 60.00 |
| touching | 90 | 90 | +0.08 nm | 0.18 | 11.75 → 11.67 |
| low contrast | 60 | 60 | +0.09 nm | 0.17 | 12.99 → 12.90 |

**The same eight cases with the default background (polynomial surface, fitted on background pixels only while the particles cover less than 30% of the frame):** all pass, bias between −0.36 and +0.21 nm, RMSE between 0.06 and 0.32. Bright particles on a dark background: RMSE 0.32 instead of 0.55, and their mean bias is +0.21 nm, which is what the uncorrected image reads as well: the distortion that used to cancel the threshold error is gone.

| Case | Found | Particle error | RMSE |
|---|---|---|---|
| 13 nm clean | 70 | +0.00 nm | 0.07 |
| 13 nm realistic | 70 | +0.07 nm | 0.10 |
| 5 nm | 80 | +0.05 nm | 0.06 |
| 25 nm | 55 | −0.13 nm | 0.15 |
| 60 nm | 30 | −0.36 nm | 0.41 |
| bright SEM | 45 | +0.21 nm | 0.32 |
| touching | 90 | +0.08 nm | 0.18 |
| low contrast | 60 | +0.04 nm | 0.16 |

**Touching-particle separation**, same images with separation on and off:

| Case | True count | On | Off | Pieces cut | Piece error |
|---|---|---|---|---|---|
| touching, 90 | 90 | 90 | 72 | 18 | +0.07 nm |
| dense, 140 | 140 | 140 | 115 | 26 | +0.05 nm |
| dense, 200 | 200 | 200 | 115 | 87 | +0.05 nm |
| overlapping, 120 | 120 | 120 | 78 | 43 | −0.03 nm |
| control: none touching | 60 | 60 | 60 | 0 | +0.01 nm |

A piece cut out of a clump takes its diameter from the radius inscribed inside the clump, which the cut does not shorten, so pieces read +0.04 to +0.21 nm long. The previous edition said they read 0.16–0.48 nm short; that number came from a bench setting the interface does not use, and the table now measures the shipped setting.

**Aggregated samples** — is the mean refused?

| Case | True count | Found | Area in clumps | Pieces never resolved | Verdict |
|---|---|---|---|---|---|
| clumped, 100 primaries | 100 | 48 | 79% | 22% | refused |
| clumped, 120 | 120 | 56 | 94% | 19% | refused |
| sintered islands, 250 | 250 | 109 | 77% | 26% | refused |
| sintered islands, 150 | 150 | 109 | 77% | 15% | refused |

**Resolution**, the same image at different particle sizes. The error is measured with the floor switched off so the size of the problem stays visible:

| Case | Median diameter | Found | Particle error | RMSE | Shipped default |
|---|---|---|---|---|---|
| 16 px particles | 16.0 px | 80 | −0.01 nm | 0.07 | measured |
| 9 px particles | 9.4 px | 80 | +0.30 nm | 0.31 | refused |
| 7 px particles | 7.5 px | 80 | +0.43 nm | 0.44 | refused |

**Scale-bar OCR:** 23 cases, **23 read exactly, zero rejected, zero wrong readings accepted**.

**Illumination correction** (strong gradient): no correction 32 of 55 matched, +1.06 nm bias, RMSE 2.07; the polynomial surface 55 of 55, −0.08 nm, RMSE 0.14; local Otsu 52 matched, +0.22/0.67; top-hat used to fail (25 objects, one matching a real particle) and has since been removed from the tool.

**Shape:** true → measured aspect ratio 1.00 → 0.980, 0.80 → 0.796, 0.60 → 0.596, 0.45 → 0.450; sphericity 1.000, 0.899, 0.785, 0.678.

**Bland-Altman:** 40 pairs with a known 0.40 bias and 1.20 SD; the tool reports 0.29 and 1.23, limits −2.12 to +2.70, 100% inside, slope 0.016.

**Batch:** six images, 270 particles, one table and one CSV.

### Real images from published papers

Six panels from two open-access papers (CC BY), each with a printed scale bar and a size distribution reported numerically. The bar was measured on the printed bar and entered for all six, because the automatic finder picked a frame line on 23 of 23 published panels.

| Image | Bar | Published | Measured | Difference |
|---|---|---|---|---|
| Nanomaterials 2024, Fig 2A | 200 nm over 34 px (entered) | 91.72 nm | 85.30 ± 14.69 (n = 143), then refused | −6.4% |
| Nanomaterials 2024, Fig 2B | 200 nm over 41 px (entered) | 81.85 nm | fails (the frame thresholds as 97% particle) | — |
| Nanomaterials 2024, Fig 2D | 200 nm over 34 px (entered) | 55.42 nm | 52.43 ± 9.47 (n = 128), then refused (8.9 px) | −5.4% |
| Nanomaterials 2024, Fig 2F | 200 nm over 35 px (entered) | 31.96 nm | 37.98 ± 7.01 (n = 69), then refused (6.5 px) | +18.8% |
| Molecules 2021, Fig 2A | 50 nm over 39 px (entered) | 54 nm (sigma 11%) | 2 objects: the mesoporous clusters merge | — |
| Molecules 2021, Fig 2B | 50 nm over 35 px (entered) | 73 nm (sigma 16%) | 61.56 ± 14.02 (n = 16), then refused | −15.7% |

Sources: https://pmc.ncbi.nlm.nih.gov/articles/PMC11478073/ and https://pmc.ncbi.nlm.nih.gov/articles/PMC8304748/. The figures themselves are not in the package.

**What this proves and what it does not:** it proves the chain runs on images the tool did not make, and that four panels measured within 6-19% of their paper before the clump guard refused them. It does not prove accuracy on an arbitrary sample: all six are silica or mesoporous silica and four come from one paper. No sample of hers has been measured yet.

### Where it fails

Deeply overlapped equal particles cannot all be counted: the distance map has no neck between two bodies that overlap, because the union has no boundary there, so such a field is either measured as clumps or refused (60 of 120 on the bench after the shape model). The clump guard now refuses a real panel it measures within 6% (Nanomaterials 2024 Fig 2A); none of the three signals tried - the share of the segmented area inside measured particles, the share touching the frame edge, and the spread of particle areas - separates it from a genuine clump, so the override checkbox is the current answer. Particles under about 12 px read large (+0.30 nm at 9 px, +0.43 at 7 px) and the tool refuses them. Low contrast produces junk objects, and a dense bright frame with a strong gradient recovers only 145 of 200. Calibration error passes straight through to every diameter, and the bar reading works on the synthetic set (23 of 23), finds the bar on 9 of 23 published panels, and reads the printed value on 1 of them. Every measurement is a 2D projection.

---

## كيف تعمل / How it works

```
grayscale → gaussian blur → Otsu (global or local) → morphology → exact Euclidean distance
transform → marker-controlled watershed → size and shape filters → nm/px calibration
→ statistics, histogram, lognormal fit
```

الجسيمات المتلامسة تُفصل بمستجمع مائي بمؤشرات: عدد الجسيمات في كل تكتل يأتي من عدد القمم في
خريطة المسافة (دليل فيزيائي)، وتُستخدم المساحة فقط لإكمال العدد. قطر القطعة المقطوعة من تكتل
يُؤخذ من نصف القطر الداخلي، ويُعاير على الجسيمات غير المقطوعة في الصورة نفسها.

Touching particles are separated with a marker-controlled watershed: the particle count in a
blob comes from the number of depth peaks in the distance map (physical evidence), and area only
tops that count up. A piece cut out of a clump takes its diameter from the inscribed radius,
calibrated against the uncut particles of the same image.

## المراجع والصور / References

- مغنتيت: *Controlled composition of Zn-doped iron oxide nanoparticles for optimised MPI
  performance*, Nanoscale Advances (2026), DOI 10.1039/d6na00526h — open access.
- فضة: `TEM; Silver Nanoparticles` — Wikimedia Commons, from NIST, public domain.
- `MCM-48`: mesoporous silica `SEM`, Monique Tso / Oliver Research Group, UC Santa Cruz —
  Wikimedia Commons, `CC BY 4.0`, 1 µm bar.

## اعتماد / Credit

إعداد **هنا وائل حمودة** · Prepared by **Hana Hamoda** — `NanoSizer`.
