// Group names are user-defined. Matching affects the decoration only, never navigation or filtering.
function illustrationFor(name: string): keyof typeof illustrations {
  const key = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[ـ\u064B-\u065F]/g, "")
    .replace(/[أإآٱ]/g, "ا");
  if (/اثاث|كراسي|مفروشات|\b(?:furniture|chairs|desks)\b/.test(key)) return "furniture";
  if (/سلامة|وقاية|حماية|خوذ|\b(?:safety|ppe|protective)\b/.test(key)) return "safety";
  if (
    /كهربا|كابلات|كوابل|اسلاك|اضاءة|انارة|\b(?:electric(?:al|s|ity)?|cables?|wiring|lighting)\b/.test(
      key,
    )
  )
    return "electrical";
  if (/بناء|انشاء|تشييد|تشطيب|اسمنت|\b(?:building|construction|cement|bricks?)\b/.test(key))
    return "building";
  if (/تغليف|تعبئة|تعليب|كراتين|\b(?:packing|packaging|cartons?|boxes)\b/.test(key))
    return "packing";
  if (/مكتبي|قرطاس|اقلام|اوراق|\b(?:office|stationery|paper|pens)\b/.test(key)) return "office";
  return "general";
}

export function ItemGroupArt({ name }: { readonly name: string }): React.JSX.Element {
  return (
    <svg className="item-group-art" viewBox="0 0 84 64" aria-hidden="true" focusable="false">
      {illustrations[illustrationFor(name)]}
    </svg>
  );
}

const illustrations = {
  electrical: (
    <>
      <ellipse cx="44" cy="55" rx="34" ry="5" fill="#827565" opacity=".14" />
      <g transform="rotate(-10 40 30)">
        <ellipse cx="28" cy="27" rx="19" ry="23" fill="#21483e" />
        <ellipse cx="31" cy="27" rx="19" ry="23" fill="#36765d" />
        <path d="M24 9Q10 13 12 33" stroke="#84ae94" strokeWidth="1.5" fill="none" />
        <path d="M31 10C10 11 10 41 29 45L52 50L58 16Z" fill="#a96b32" />
        <g stroke="#f6c170" fill="none" strokeWidth="3">
          <path d="M33 11C15 12 13 41 31 44M38 12C20 13 18 42 36 45M43 13C25 14 23 43 41 46M48 14C30 15 28 44 46 47M53 15C35 16 33 45 51 48" />
        </g>
        <path d="M20 18L42 23" stroke="#fff7da" opacity=".46" strokeWidth="3" />
        <ellipse cx="51" cy="34" rx="19" ry="23.5" fill="#123d34" />
        <ellipse cx="55" cy="34" rx="19" ry="23.5" fill="#33745c" />
        <ellipse cx="55" cy="34" rx="15.5" ry="20" fill="none" stroke="#65957d" strokeWidth="1.5" />
        <ellipse cx="55" cy="34" rx="8" ry="10" fill="#c9d8c7" />
        <ellipse cx="56" cy="34" rx="5.5" ry="7" fill="#153d33" />
        <path
          d="M52 19L58 20M47 45L51 48M64 40L66 35"
          stroke="#225742"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
      <path d="M17 32Q5 38 11 49Q15 56 31 55" fill="none" stroke="#314941" strokeWidth="4" />
      <path d="M30 55H38" stroke="#cf8940" strokeWidth="2.5" />
    </>
  ),
  building: (
    <>
      <path d="M4 47L41 62L82 45L45 34Z" fill="#8c693b" opacity=".14" />
      <path d="M8 35L43 22L77 35L42 50Z" fill="#d49969" />
      <path d="M8 35L42 49V60L8 46Z" fill="#cb8051" />
      <path d="M42 49L77 35V46L42 60Z" fill="#985037" />
      <path d="M24 42V52M60 42V52" stroke="#f2d4ac" strokeWidth="1.5" />
      <path d="M8 31L42 45L77 31V35L42 49L8 35Z" fill="#e6dbc5" />
      <path d="M8 21L43 8L77 21L42 35Z" fill="#edb481" />
      <path d="M8 21L42 35V46L8 32Z" fill="#db905a" />
      <path d="M42 35L77 21V32L42 46Z" fill="#a95f42" />
      <path d="M25 28L60 14M25 28V39M60 28V39M60 28L25 14" stroke="#f5e6d1" strokeWidth="1.4" />
      <g fill="#a45a39">
        <path d="M31 28l5-2 4 2-5 2zM39 31l5-2 4 2-5 2zM48 27l5-2 4 2-5 2zM57 23l5-2 4 2-5 2zM64 20l4-1.5 4 2-4 1.5z" />
      </g>
      <path d="M9 17L43 4L60 10L26 24Z" fill="#ffd09a" />
      <path d="M9 17L26 24V34L9 27Z" fill="#d18756" />
      <path d="M26 24L60 10V20L26 34Z" fill="#ad6140" />
      <path
        d="M16 17l5-2 4 1.5-5 2zM24 14l5-2 4 1.5-5 2zM32 11l5-2 4 1.5-5 2zM40 8l5-2 4 1.5-5 2zM22 20l5-2 4 1.5-5 2zM30 17l5-2 4 1.5-5 2zM38 14l5-2 4 1.5-5 2zM46 11l5-2 4 1.5-5 2z"
        fill="#ac6441"
      />
    </>
  ),
  office: (
    <>
      <path d="M3 46L39 61L80 44L42 30Z" fill="#77603b" opacity=".14" />
      <path d="M9 36L44 23L74 34V44L38 58L9 46Z" fill="#a9752e" />
      <path d="M10 36L38 47L72 34V42L38 55L10 44Z" fill="#efddbb" />
      <path d="M10 36L38 47V56L10 44Z" fill="#ffefd4" />
      <path d="M9 35L44 22L74 33L38 48Z" fill="#d8a44a" />
      <path d="M20 26L41 17L70 28V36L49 45L20 34Z" fill="#244e40" />
      <path d="M22 26L48 36L68 29V35L48 42L22 32Z" fill="#fff8e9" />
      <path d="M48 36L68 29V35L48 42Z" fill="#bdcbbb" />
      <path d="M19 25L41 15L71 27L48 38Z" fill="#4b866a" />
      <path d="M52 35L59 32L59 45L55 43L52 47Z" fill="#bf7546" />
      <g transform="translate(9 1)">
        <path d="M9 28L3 8L6 7L14 27Z" fill="#264d43" />
        <path d="M3 8L3 2L6 7Z" fill="#c7944d" />
        <path d="M16 27L14 1L18 1L20 27Z" fill="#e4a341" />
        <path d="M14 1H18V5H14Z" fill="#cb7650" />
        <path d="M18 29L27 8L31 10L22 31Z" fill="#336650" />
        <path d="M3 21C3 17 27 17 27 21L24 40Q15 45 6 40Z" fill="#204e40" />
        <path d="M3 21Q13 26 27 21L24 40Q15 45 6 40Z" fill="#47856b" />
        <path d="M19 23L27 21L24 40L18 42Z" fill="#2c634e" />
        <path d="M8 24L10 39" stroke="#95bba4" strokeWidth="2" />
      </g>
    </>
  ),
  packing: (
    <>
      <path d="M4 43L38 59L81 43L47 30Z" fill="#8a6833" opacity=".14" />
      <path d="M8 16L36 5L63 16L35 29Z" fill="#efca90" />
      <path d="M8 16L35 28V56L8 44Z" fill="#dba464" />
      <path d="M35 28L63 16V44L35 56Z" fill="#ad713e" />
      <path d="M18 12L26 9L52 21V33L45 36V24Z" fill="#f8dfac" />
      <path d="M45 24L52 21V33L45 36Z" fill="#d5b783" />
      <path d="M12 29L25 35V45L12 39Z" fill="#fcf5df" />
      <path
        d="M15 33L15 38M17 34L17 39M20 35L20 40M22 36L22 41"
        stroke="#4c5344"
        strokeWidth="1.2"
      />
      <path d="M27 42V48M30 43V49" stroke="#815733" strokeWidth="1.2" />
      <path d="M43 42Q44 35 60 35Q76 35 77 42V51Q76 58 60 58Q44 58 43 51Z" fill="#2d604e" />
      <path d="M43 42L51 47V56Q43 54 43 51Z" fill="#468369" />
      <ellipse cx="60" cy="42" rx="17" ry="7.5" fill="#69a286" />
      <ellipse cx="60" cy="42" rx="11" ry="4.8" fill="#f9ebc6" />
      <path d="M50 42Q60 35 70 42Q60 40 50 44Z" fill="#af7a49" />
    </>
  ),
  safety: (
    <>
      <ellipse cx="43" cy="52" rx="36" ry="6" fill="#77603b" opacity=".14" />
      <path
        d="M11 37C11 16 23 7 41 7C57 7 68 20 68 38L79 44Q80 49 64 53Q37 59 7 44Q4 40 11 37Z"
        fill="#b77528"
      />
      <path d="M11 35C11 15 25 7 39 7C56 7 69 20 68 36Q48 49 11 35" fill="#f3bb4b" />
      <path d="M12 34Q11 18 27 10Q16 21 21 39L12 38Z" fill="#dc962e" />
      <path d="M27 8Q42 2 51 11Q60 17 60 33L54 36Q51 12 27 8Z" fill="#c28329" />
      <path d="M27 8Q40 1 47 8Q56 13 58 32L53 33Q48 13 27 8Z" fill="#ffda74" />
      <path d="M9 36Q33 47 67 35L79 43Q72 53 45 51Q26 50 7 42Z" fill="#f4bb49" />
      <path d="M9 36Q33 48 68 36" stroke="#ae7125" strokeWidth="2" fill="none" />
      <path d="M11 33L39 39V46L11 40Z" fill="#29614d" />
      <path d="M14 34L19 35V41L14 40Z" fill="#96b7a2" />
      <path
        d="M24 13Q32 8 42 20"
        stroke="#ffe698"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
    </>
  ),
  furniture: (
    <>
      <ellipse cx="43" cy="55" rx="31" ry="5" fill="#77603b" opacity=".14" />
      <g stroke="#384d45" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M40 38V50" strokeWidth="6" />
        <path d="M18 54L40 50L64 54M38 59L40 50L55 46M40 50L25 47" strokeWidth="3" />
        <path d="M18 55h1M37 59h1M64 55h1" strokeWidth="5" />
      </g>
      <path d="M18 10Q14 4 24 3L46 5Q52 5 52 12L50 32L23 35Z" fill="#20463b" />
      <path d="M22 9Q21 3 29 4L47 6Q51 6 51 11L49 31L26 33Z" fill="#46836b" />
      <path d="M26 11L48 13M27 17L48 19M28 23L48 25" stroke="#36715b" strokeWidth="2" />
      <path d="M29 8L46 10" stroke="#77ac8e" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M51 33L61 26V35L53 40" stroke="#253d35" strokeWidth="3" fill="none" />
      <path d="M51 24L63 26" stroke="#334c41" strokeWidth="4" strokeLinecap="round" />
      <path d="M20 33L48 29L63 35V40L42 45L21 39Z" fill="#1f4c3e" />
      <path d="M20 33L47 28L64 34L42 40Z" fill="#59967b" />
      <path d="M24 29V37L38 42V33" stroke="#314b40" strokeWidth="3" fill="none" />
      <path d="M21 27L40 32" stroke="#354d44" strokeWidth="4.5" strokeLinecap="round" />
      <path d="M21 26L40 31" stroke="#c39855" strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  general: (
    <>
      <path d="M4 44L41 61L80 45L42 29Z" fill="#79633f" opacity=".14" />
      <path d="M8 26L38 15L72 27L41 41Z" fill="#6e9d84" />
      <path d="M8 26L41 40V57L8 43Z" fill="#36765d" />
      <path d="M41 40L72 27V44L41 57Z" fill="#204e40" />
      <path d="M8 26L41 40L72 27V31L41 44L8 30Z" fill="#1c4638" />
      <path d="M13 35L26 40V46L13 41Z" fill="#fff1d2" />
      <path d="M55 40L64 36" stroke="#97b89f" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M18 13L43 4L63 12L38 22Z" fill="#efca90" />
      <path d="M18 13L38 21V35L18 27Z" fill="#d9a160" />
      <path d="M38 21L63 12V26L38 35Z" fill="#aa6d3e" />
      <path d="M25 10.5L32 8L52 16V23L45 25.5V18.5Z" fill="#fae4b7" />
      <path d="M45 18.5L52 16V23L45 25.5Z" fill="#d9b67b" />
      <path d="M23 20L31 23V28L23 25Z" fill="#fff8e9" />
    </>
  ),
};
