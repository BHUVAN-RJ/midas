# Block: activities

All live in `SidekickLogic.ACTIVITIES`. Times are at the usual pace; research in midas-intel
`docs/research/grounding/ANALYSIS.md` section 1.

| Id | Name | Kind | Picture | Steps | Taps felt |
|---|---|---|---|---|---|
| `paced` | Paced Breathing | breath | orb | In 4, Out 6 (6 a minute), for the chosen length | In: light taps every 0.5 s, rising; Out: one medium, then soft every 1 s, fading |
| `sigh` | Cyclic Sigh | breath | orb | In 2.5, In Again 1, Out 6.5 | In Again: two firm taps |
| `box` | Box Breathing | breath | square | In 4, Hold 4, Out 4, Hold 4; hold note | Hold: one soft tap |
| `478` | 4-7-8 Breathing | breath | orb | In 4, Hold 7, Out 8; 4 rounds whatever the length (Weil); hold note | as above |
| `chest` | Hand on Chest | breath | pulse | Feel It Rise 4, Feel It Fall 6 | as In/Out |
| `senses` | 5-4-3-2-1 | taps | number + dots | 5 see, 4 touch, 3 hear, 2 smell, 1 taste; tap for each one | light per tap, medium per new sense |
| `butterfly` | Butterfly Tap | guided | wings | Left 1 s / Right 1 s for 90 s; intro "Cross your arms. Tap with the phone." | left light, right firm |
| `body` | Body Scan | guided | body | Feet, Legs, Belly, Chest, Hands, Shoulders, Jaw, Face, Whole Body (10-15 s each) | one soft tap per step |
| `pmr` | Tense and Release | guided | squeeze | Hands, Arms, Shoulders, Face, Belly, Legs: tense 5 s, Let Go 10 s | tense: firm taps rising; let go: one soft |
| `object` | Hold an Object | guided | pebble | Hold Something, Weight, Temperature, Texture, Edges, Colour | one soft per step |
| `cold` | Cold Water | guided | thermo | Get Cold Water 20, Face In 30, Breathe Out 20; note "Skip this one with a heart condition." | medium on Face In |
| `orient` | Look Around | guided | sweep | Look Left, Name It, Look Right, Something Blue, Something Round, The Light, You Are Here (10 s each) | one soft per step |
| `categories` | Categories Game | taps | letter | one category per game (Animals, Foods, Cities, Names, Things in a Kitchen, in turn), 13 letters, tap for each | light per tap |
| `place` | Calm Place | guided | horizon | Picture a Place, See, Hear, Feel, Stay | one soft per step |

Every exercise opens with "This will pass." (1.8 s; Butterfly shows its intro instead). Tap the
picture to pause a timed one, or for the next one in a tap one; Next skips a guided step; Stop
ends and saves when it ran 15 s or more. Leaving the page pauses (the shell stops the taps too).

Adding one: an entry in `ACTIVITIES` (and its id in the two `exercise` enums and the
`exercise.default` values); a new picture is a `PICTURES` entry in the app plus CSS for its poses,
its class added to the `picture.*` selector list.

Not built: safe-message crisis flow, 988 (founder: no 988 button), a first-attack/chest-pain line
(G17: not asked; wellness words only), voice guidance (tones only).
