# NanoSizer

أداة ويب ثابتة تقيس أقطار الجسيمات النانوية من صور TEM و SEM داخل المتصفح، بلا خادم وبلا رفع للصور.

إعداد: هنا حمودة
الإصدار: 1.0.0، بناء 31 ديسمبر 2026
الرخصة: MIT

## الروابط

- صفحة المشروع: https://henosci01-lang.github.io/nanosizer/
- الأداة: https://henosci01-lang.github.io/nanosizer/app/

## ما هي الأداة

NanoSizer مجلد ملفات HTML و JavaScript يُفتح في المتصفح مباشرة، بلا خادم وبلا خطوة بناء. تُحمَّل الصورة داخل المتصفح، وتُعاير مرة واحدة على شريط المقياس، ثم تُكتشف الجسيمات ويُقاس كل واحد منها. لا تُرفع أي صورة إلى أي مكان، ولا شيء يُثبَّت، والحساب كله على جهاز المستخدم.

## ما تقيسه

- قطر الجسيم
- أقصى وأدنى Feret (max/min Feret)
- الاستدارة (sphericity)
- نسبة الأبعاد (aspect ratio)

وتُخرج المتوسط والانحراف المعياري ومعامل الاختلاف (CV) ومؤشر تعدد التشتت (PDI) وقيم d10/d50/d90، وجدولًا لكل جسيم على حدة، وملف CSV، وتقرير PDF من صفحة واحدة. تعالج دفعة تصل إلى 24 صورة، وتقارن النتائج بالقياس اليدوي بطريقة Bland-Altman.

المعايرة تعمل على ثلاث طبقات:

1. ملف تعريف جهاز محفوظ.
2. القيمة المطبوعة في البيانات الوصفية للصورة أو في اسم الملف.
3. إيجاد شريط المقياس تلقائيًا وقراءة قيمته بـ OCR.

## ما ترفض قياسه

- العينات المتكتلة (clumped) تُرفض ولا تُقاس.
- الجسيمات الأصغر من نحو 12 بكسل تُرفض.
- الجسيمات المتراكبة تُفصل فقط حتى مسافة تعادل قطرًا واحدًا تقريبًا.

## نتائج التحقق (بناء 31 ديسمبر 2026)

على ثماني صور صناعية بأقطار معلومة:

- عدد الجسيمات صحيح في 8 من 8 صور.
- خطأ كل جسيم بين −0.36 و +0.21 نانومتر.
- RMSE بين 0.06 و 0.41 نانومتر.

فصل الجسيمات المتلاصقة أعاد 90 و140 و198 و120 جسيمًا.

مكتشف شريط المقياس يجد الشريط في 9 من 23 لوحة منشورة، ويقرأ قيمته في واحدة منها. مجموعة العناوين المرسومة: 23 من 23.

## حدود معروفة

- التباين الضعيف والإطار الساطع الكثيف ذو التدرج: النتائج ما زالت جزئية.
- المعايرة هي أكبر مصدر للخطأ.
- كل القياسات إسقاطات ثنائية الأبعاد.
- الأداة ليست بديلًا عن ImageJ أو Fiji أو DLS أو NTA.

## التشغيل محليًا

افتح `app/index.html` في المتصفح. لا خادم، ولا خطوة بناء، ولا تثبيت. أو:

```
git clone https://github.com/henosci01-lang/nanosizer.git
```

ثم افتح `app/index.html` من النسخة المستنسخة.

## بنية المستودع

- `index.html` في الجذر: صفحة المشروع (عربي وإنجليزي)، وهي الصفحة المنشورة على GitHub Pages.
- `app/`: ملفات الأداة الثابتة، وتُقدَّم على https://henosci01-lang.github.io/nanosizer/app/

## الرخصة

MIT. النص الكامل في `LICENSE`. حقوق النشر (c) 2026 هنا حمودة.

## الاستشهاد

البيانات في `CITATION.cff`:

```bibtex
@software{hamoda_nanosizer_2026,
  author  = {Hamoda, Hana},
  title   = {NanoSizer: a browser tool for measuring nanoparticle diameters in TEM and SEM images},
  year    = {2026},
  version = {1.0.0},
  license = {MIT},
  url     = {https://github.com/henosci01-lang/nanosizer}
}
```

---

# NanoSizer (English)

A static web tool that measures nanoparticle diameters from TEM and SEM images in the browser, with no server and no image upload.

Author: Hana Hamoda
Version: 1.0.0, build of 31 December 2026
Licence: MIT

## Links

- Project page: https://henosci01-lang.github.io/nanosizer/
- The tool: https://henosci01-lang.github.io/nanosizer/app/

## What the tool is

NanoSizer is a folder of HTML and JavaScript files opened directly in the browser, with no server and no build step. The image is loaded in the browser, calibrated once against the scale bar, then the particles are detected and each one is measured. No image is uploaded anywhere, nothing is installed, and all computation runs on the user's own machine.

## What it measures

- Particle diameter
- Maximum and minimum Feret
- Sphericity
- Aspect ratio

It reports the mean, standard deviation, coefficient of variation (CV), polydispersity index (PDI) and d10/d50/d90, a per-particle table, a CSV file and a one-page PDF. It processes a batch of up to 24 images, and compares its results against manual measurement with a Bland-Altman analysis.

Calibration works on three layers:

1. A saved instrument profile.
2. The printed value in the image metadata or the filename.
3. Automatic scale-bar detection with OCR of the bar value.

## What it refuses to measure

- Clumped samples are refused.
- Particles smaller than about 12 px are refused.
- Overlapped particles are resolved only down to about one diameter.

## Validation (build of 31 December 2026)

On eight synthetic images with known diameters:

- Correct particle count in 8 of 8 images.
- Per-particle error between -0.36 and +0.21 nm.
- RMSE between 0.06 and 0.41 nm.

Touching-particle separation returned 90, 140, 198 and 120 particles.

The scale-bar finder locates the bar on 9 of 23 published panels and reads its value on 1. The rendered label set is 23 of 23.

## Known limits

- Weak contrast and a dense bright frame with a gradient remain partial.
- Calibration is the largest error source.
- All measurements are 2D projections.
- The tool is not a replacement for ImageJ, Fiji, DLS or NTA.

## Running it locally

Open `app/index.html` in a browser. No server, no build step, no install. Or:

```
git clone https://github.com/henosci01-lang/nanosizer.git
```

then open `app/index.html` from the clone.

## Repository layout

- `index.html` at the root: the bilingual project page, served by GitHub Pages.
- `app/`: the tool's static files, served at https://henosci01-lang.github.io/nanosizer/app/

## Licence

MIT. Full text in `LICENSE`. Copyright (c) 2026 Hana Hamoda.

## How to cite

The metadata is in `CITATION.cff`:

```bibtex
@software{hamoda_nanosizer_2026,
  author  = {Hamoda, Hana},
  title   = {NanoSizer: a browser tool for measuring nanoparticle diameters in TEM and SEM images},
  year    = {2026},
  version = {1.0.0},
  license = {MIT},
  url     = {https://github.com/henosci01-lang/nanosizer}
}
```
