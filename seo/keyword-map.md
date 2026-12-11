# Keyword map

SEO, AEO & GEO tune-up, phase 1. This file only proposes target keywords. Nothing on the site changes in this pull request. Once you approve the keywords (or tell me what to swap), the wording pull request uses them.

This folder sits outside `public/`, so it never deploys.

## How I picked them
- **Search Console**, Nov 21 to Dec 4: the searches the site already shows up for, and where.
- **Live Google results**, checked Dec 6 from Boston in a private window.
- **What competitors rank for**, from The Knot, Hello Photo Booth, 360 Boothy, and others on page 1.
- **Monthly Google searches**, from Semrush (US, checked Dec 8). Bing’s keyword tool only had numbers for the broad terms, which matched Semrush’s order.

## How many people search (per month, Semrush, US)
| Search | Per month | Difficulty (0–100) |
|---|---|---|
| mirror photo booth | 3,600 | 38 |
| magic mirror photo booth | 1,900 | 45 |
| photo booth rental cost | 880 | 1 |
| mirror photo booth rental | 590 | 25 |
| photo booth boston | 390 | 18 |
| selfie mirror photo booth | 390 | 17 |
| boston photo booth | 260 | 21 |
| boston ma photo booth rental | 210 | 4 |
| photo booth rental boston | 170 | 3 |
| how much do photo booth rentals cost | 170 | 2 |
| photo booth rental boston ma | 140 | 2 |
| sweet 16 photo booth | 140 | 3 |
| wedding photo booth rental cost | 90 | 0 |

The national numbers (“mirror photo booth”) include people everywhere, so only part of them are near Boston. The Boston searches add up to about 1,200 a month, and every one of them is easy to rank for (difficulty under 25). The biggest gap is the map pack for those Boston searches, which needs the verified Google Business Profile.

Each keyword goes to one page only, so two pages never compete for the same search.

## Where things stand (Dec 6)
| Search | Now | Note |
|---|---|---|
| magic mirror photo booth rental Boston | #1, and cited first in the AI Overview | Keep as is. Don’t change the home title. |
| photo booth rental Boston | Not on page 1 or 2 | Google shows the map pack first, so the verified Google Business Profile matters most here. |
| wedding photo booth rental Boston | Not on page 1 or 2 | The Knot is #1. Needs more depth on the wedding page plus wedding directory listings. |
| mirror photo booth rental massachusetts | Position 6 | Already close. Belongs to the Magic Mirror page. |
| mirror booth rental boston | Position 67 | Same page. |

## The map
“Keep” means the current text already fits the keyword. Any title change also goes into that page’s share title (og:title).

### 1. Home `/`
- **Main:** magic mirror photo booth rental Boston
- **Also:** photo booth Boston, Boston photo booth, photo booth rental Boston MA, photo booth rental Greater Boston
- **Title:** keep, “Magic Mirror Photo Booth Rental in Boston, MA”
- **H1:** keep
- **Description:** keep
- **Later:** alt text on the first photos in the photo wall (technical pull request).

### 2. The Magic Mirror `/magic-mirror/`
- **Main:** mirror photo booth rental Boston
- **Also:** mirror photo booth rental Massachusetts, selfie mirror photo booth, mirror booth rental Boston
- **Title:** change “Magic Mirror Photo Booth Features | Boston” to “Mirror Photo Booth Rental in Boston | The Magic Mirror”
- **H1:** change “The Magic Mirror” to “The Magic Mirror photo booth”
- **Description:** “A full-length selfie mirror photo booth with animations, voice guidance, studio lighting and instant prints for events across Greater Boston and Massachusetts.”
- **Why:** this is the page’s best chance. It’s at position 6 already, and “mirror photo booth rental” gets about 590 searches a month. The title doesn’t yet say “rental.” “Selfie mirror photo booth” gets about 390 searches a month but appears nowhere on the site.

### 3. Weddings `/wedding-photo-booth/`
- **Main:** wedding photo booth rental Boston
- **Also:** wedding magic mirror, mirror photo booth for weddings, wedding photo booth Boston
- **Title:** keep
- **H1:** keep
- **Description:** keep
- **Later:** local proof (venues from your list) and a short FAQ.

### 4. Corporate and galas `/corporate-photo-booth/`
- **Main:** corporate event photo booth rental Boston
- **Also:** gala photo booth rental, branded photo booth Boston, company party photo booth
- **Title:** keep
- **H1:** keep
- **Description:** keep
- **Later:** organizations from your list and a short FAQ.

### 5. Prom, graduation and campus `/prom-and-campus-photo-booth/`
- **Main:** prom photo booth rental Boston
- **Also:** graduation photo booth rental, college event photo booth Boston, campus photo booth
- **Title:** change “Prom, Graduation & Campus Photo Booth Rental | Boston” to “Prom, Graduation & Campus Photo Booth Rental in Boston” (reads as one phrase, matching the other event pages)
- **H1:** change “Prom, graduation and campus photo booth rental” to “Prom, graduation and campus photo booth rental in Boston”
- **Description:** keep
- **Later:** the 10 schools from your list and a short FAQ.

### 6. Birthdays and sweet 16s `/birthday-photo-booth/`
- **Main:** birthday photo booth rental Boston
- **Also:** sweet 16 photo booth rental Boston, party photo booth rental Boston, milestone birthday photo booth
- **Title:** keep
- **H1:** keep
- **Description:** keep
- **Note:** this page already lines up with its keywords, so I don’t plan any changes here.

### 7. Pricing `/pricing/`
- **Main:** photo booth rental cost Boston
- **Also:** how much do photo booth rentals cost, photo booth rental prices, mirror photo booth rental price
- **Title:** change “Photo Booth Rental Prices in Boston | Magic Mirror” to “Photo Booth Rental Cost in Boston | Magic Mirror Packages”. “Cost” gets about 880 searches a month, and it’s one of the easiest terms on this list.
- **H1:** keep
- **Description:** change to “How much a mirror photo booth rental costs in Boston: Bronze $650 (3 hours), Silver $850 (4 hours), Gold $1,100 (5 hours). Two attendants included.”
- **Why:** Google’s AI Overview currently says your prices run “around $650 to $949,” which doesn’t match your packages. A description that answers the cost question directly gives Google the right numbers to quote.
- **Note:** the site writes Gold as both “$1100” and “$1,100.” I’d use “$1,100” everywhere.

### 8. Gallery `/gallery/`
- **Main:** photo booth pictures from Boston events
- **Also:** photo booth prints, magic mirror photo booth examples
- **Title:** keep
- **H1:** keep
- **Description:** keep

### 9. About `/about-us/`
- **Main:** Magic Mirror Rental Services (the business name)
- **Also:** Boston photo booth company, Northeastern photo booth
- **Title:** change “About Us | Boston Photo Booth Rental Since 2019” to “About Magic Mirror Rental Services | Boston Since 2019”
- **H1:** keep
- **Description:** keep
- **Why:** several Boston companies use nearly the same name, like “Boston Magic Mirror” and “Magic Mirror of New England.” Putting your full name in the About title helps Google and AI tools tell you apart.

### 10. FAQ `/faq/`
- **Main:** photo booth rental questions (setup, space, travel fee, deposit)
- **Also:** how much space does a photo booth need, photo booth travel fee Boston, which towns you serve
- **Title:** keep
- **H1:** keep
- **Description:** keep
- **Why:** this page gets quoted by AI answers. Its answers are already short and direct, so no keyword changes are needed.

### 11. Print templates `/template-gallery/`
- **Main:** photo booth print templates
- **Also:** custom photo booth print design
- **Title:** keep
- **H1:** keep
- **Description:** keep

## Not targeted, on purpose
- **“photo booth rental near me” and the map pack:** these come from the Google Business Profile, not a page. They’re covered in the profile plan.
- **Town pages (Cambridge, Quincy, and others):** not part of this tune-up. The towns stay as listed on the FAQ.
- **“step and repeat,” “360 booth,” and other booth types:** you don’t offer them, so we won’t chase those searches.

## Summary of proposed changes
| Page | Title | H1 | Description |
|---|---|---|---|
| The Magic Mirror | change | change | change |
| Prom, graduation and campus | change | change | keep |
| Pricing | change | keep | change |
| About | change | keep | keep |
| The other 7 pages | keep | keep | keep |

Reply on this pull request with “approved” or any keywords you want swapped. I’ll start the wording pull request after that.
