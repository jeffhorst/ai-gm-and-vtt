# Overland atlas artwork

## During play

Before narrating a prominent feature, check the atlas and map what the party can see. Record cities, roads, rivers, mountains and similar features in the same turn. Preserve the existing coordinates, survey status, notes and travel history. Keep undiscovered sites private. The atlas upsert tool publishes a site to the party.

For each known road segment, append a sentence such as `Road to Oakhaven.` to one endpoint’s notes. Use the exact adjacent site name. Map longer roads one hex at a time. Trace rivers through adjacent river hexes. Inspect the player map with Journey both on and off. A road remains visible regardless of who has traveled it.

## Art direction

Choose fantasy imagery first, then match the existing artwork. Use ink, watercolor, parchment, and small illustrated landmarks. Draw roads as winding yellow dashes without pavement or centerlines. Reserve the red arrow for travel. Keep one grid cell per campaign coordinate. Adjacent sites share an edge. Every painted terrain hex needs selectable content, including the ground between named places.

The renderer loads only the sheets needed by the visible terrain and landmarks. Each of the six transparent sheets in `apps/web/public/atlas` has five subjects with five illustrations apiece. The SVG view boxes in `apps/web/src/lib/atlas-crops.ts` follow the painted edges of each subject. `atlas-symbols.ts` chooses a drawing by position and checks other placements within 200 map units. Buildings only appear where a known site calls for them.

Only the viewer's projected sites drive the landscape. Neighboring terrain entries are illustrative, with local descriptions and links to adjacent known sites. A recorded site takes precedence at its coordinates. Waterways join neighboring river cells. Only the Journey overlay represents recorded travel.

## Illustration prompts

The built-in image generation tool used the original `symbols.png` as the visual reference and transparent output. Each request used this shared prompt followed by its five rows.

Use case stylized-concept. One production TRANSPARENT square sprite sheet of 25 individually drawn miniature FANTASY WORLD MAP SYMBOLS. The provided image is STYLE reference only, ignore its layout. Use its rich dark brown ink outlines, irregular etched hatching, luminous hand painted medieval watercolor, muted earthy pigments. Front view slightly from above. Strong silhouettes legible at small scale. CRITICAL LAYOUT: exact 5 columns x 5 rows, invisible equal square cells with centres at 10%,30%,50%,70%,90% on both axes. One isolated illustration centered per cell, occupying only 75% of cell width and height. Leave generous fully transparent gutters so nothing touches. No backgrounds, no ground patches, no labels or grid lines, no cast shadows, no borders. Each row contains FIVE genuinely distinct illustrations of the same kind, each with a DIFFERENT silhouette, proportions, arrangement, details and natural color variation. No cloned images. Every column MUST show a different design. Each row from top to bottom:

### wood.png

1. Five different variations of leafy olive green oak tree (windswept, very broad, narrow young, crooked ancient, two trunks)
2. Five different variations of dark evergreen pine tree (slender spire, broad fir, crooked, sparse, layered)
3. Five different variations of autumn tree (russet, gold, scarlet, burnt orange, amber)
4. Five different variations of bare twisted dead tree (forked, tall, broken, leaning, gnarled)
5. Five different variations of fruit orchard tree with red apples, varying shapes

### wild.png

1. Five different variations of silver birch with pale white trunk and light green leaves
2. Five different variations of weeping willow with long drooping trailing olive boughs
3. Five different variations of red-brown bark cedar with flat spreading boughs
4. Five different variations of slender tall narrow poplar with yellow-green leaves
5. Five different variations of ancient mossy tree stump with broken roots

### ground.png

1. Five different variations of wild grassy tufts
2. Five different variations of cattails with brown seed heads and reeds
3. Five different variations of low rounded green bramble bush with little red berries
4. Five different variations of small clump of tiny wildflowers (ivory, yellow, violet, red, blue)
5. Five different variations of group of woodland ferns with arching fronds

### rock.png

1. Five different variations of rolling grassy green hills, subtle hatched slopes
2. Five different variations of group of tall angular snow-capped mountain peaks
3. Five different variations of ochre sand dunes
4. Five different variations of cluster of weathered grey boulders with moss
5. Five different variations of rocky crag or broken cliff outcrop with jagged stone spires

### places.png

1. Five different variations of tiny hamlet of red thatch cottages
2. Five different variations of wooden medieval ferry raft with pole and cargo without water
3. Five different variations of roofless ruined gothic stone manor with broken walls
4. Five different variations of small medieval stone keep with slate roof towers
5. Five different variations of walled medieval city with many red rooftops

### sites.png

1. Five different variations of mine entrance with wooden supports in rock
2. Five different variations of solitary stone watchtower
3. Five different variations of tiny timber windmill with four sails
4. Five different variations of small wayside stone shrine
5. Five different variations of old stone arch bridge without water

## Initial style study

## apps/web/public/atlas/symbols.png

Use case: stylized-concept. Create ONE production-ready transparent square atlas of individual fantasy map symbols, in the hand drawn pen and watercolor style of the reference. IMAGE 1 is a style reference only. Extract the aesthetic of its miniature village and charming uneven ink outlined trees, redraw new assets. Deliver a regular precisely spaced 4 columns by 4 rows grid of SIXTEEN SEPARATE isolated sprites on TRANSPARENT background. All cells square, equally sized. Each drawing centered in its own cell, fully contained with 12% transparent padding on every side. Absolutely no actual grid lines, no terrain behind the symbols, NO ground patches, NO frames or hexes or backgrounds, no banners, NO words numbers or letters. Brown-black distinct slightly wobbly heavy outline, rich textured ochre and muted olive watercolor fill like an antique hand painted board game. Frontal slightly elevated view. Trees stand upright with visible dark trunks, simple iconic shapes. Top row from left to right: ONE leafy olive broadleaf oak, ONE tall dark green pine, ONE round golden orange leafy tree, ONE bare twisted brown oak tree. Second row from left: a tiny village of five red tile roofed cottages gathered around a well, a small wooden medieval ferry raft with a pole and a few barrels (no water), a burned roofless gothic ruined stone manor house with black gables, a little slate roof stone fort with towers. Third row from left: three low grassy rolling hills in ink hatching, a group of three snow-capped mountain peaks, dark mine entrance in a rock outcrop, walled medieval city with red rooftops. Bottom row from left: wild green grassy tufts, a small clump of cattails and reeds, a pair of ocher sand dunes, a fruit tree with small red apples. No cast shadows. Transparent gaps between ALL drawings. Rectilinear layout, exactly 16 individual symbols at regular intervals.

## Earlier painted tile studies

These two files are retained as design studies. The current renderer does not load them.

## apps/web/public/atlas/terrain.png

Use case: stylized-concept. Asset type: ONE square 2048x2048 fantasy overland terrain texture atlas sprite sheet for an RPG, a precise 4 by 4 matrix of SIXTEEN DISTINCT equal square terrain paintings edge to edge. Each cell occupies exactly 25% of the sheet width and height, completely filled all the way out to its square boundaries. NO borders, grid lines, gutters, gaps, frames, typography, labels, symbols, UI, letters, numbers, icons or hex outlines. Will be masked with point-up hexagons in software later, so keep each key landmark centered within the middle half of its square. All terrain is seen from high overhead at a steep 70-degree bird's-eye angle looking down onto the land (no horizon, no sky, no clouds). A master fantasy cartographer's luxurious gouache and fine pen illustration of lush old-world river country in early autumn. Rich jewel-like pigments, sage grass, ochre wheat, dark emerald tree clumps, glacial teal water, warm terracotta tile roofs, blue slate shadows, luminous amber light raking from top left. Tiny exquisitely painted details, strong dimensional relief. Shape language clear when tiny. Each scene covers several miles of countryside, features miniature landmarks, surrounded by continuous natural terrain up to its edges. No cutaway land or floating islands.
ROW ONE left to right: 1. a broad beautiful winding blue river running top to bottom with a tiny wooden ferryboat and opposing landing docks and willows, NO bridge; 2. a compact market town of warm red roofs and steeple nestled in a patchwork of golden fields with trees and a pale winding road; 3. winding dirt road through an autumn apple orchard, orderly rows of rounded amber and olive trees in open woodland; 4. a burned-out ruined gothic stone manor with black broken towers and roofless walls in a clearing on a grassy crag, among sunny rolling hills.
ROW TWO: 1. lush dense pine and oak forest, dark emerald crowns and shafts of light; 2. rolling grassy hills with exposed pale rocky ridges and patches of shrubs, no buildings; 3. sunlit open yellow-green grassland plains with a few scattered trees and wildflowers, no buildings; 4. wide azure meandering river with shallows and gravel shoals, green tree lined shores.
ROW THREE: 1. vast snowy craggy granite mountain peaks with deep blue shadows; 2. swamp with mossy pools, reeds, dark twisting cypress and tiny islands; 3. vivid tawny sandy desert dunes and eroded sandstone formations; 4. rippling deep sapphire open sea with sun glints and whitecaps filling entire square.
ROW FOUR: 1. medieval walled city, dense clusters of orange-roofed houses within circular stone walls; 2. small slate-roofed fortified keep with battlements on a raised grassy rocky knoll; 3. rocky hillside mining camp with timber supports at a dark mine entrance, spoil piles, wooden sheds; 4. green headland with limestone cliffs and a sandy beach, turquoise ocean and white breaking waves. Exactly four columns and four rows. Full bleed square sheet. No words.

## apps/web/public/atlas/vellum.png

Use case: stylized-concept. A square full bleed premium dark fantasy cartographic background texture, intended as the uncharted fog-of-war surface underneath bright illustrated overland map hex tiles. An antique celestial navigator's chart on midnight blue-green dyed vellum. Delicate, barely visible gold and antique bronze hairline contour curves in sparse concentric groups like very fine topographic engraving in the upper left corner and lower right corner, a few thin intersecting rhumb lines and tiny gold stipples. Moody petrol teal, smoky ink-blue clouds of mist, a softly luminous desaturated slate teal center, deep dark navy edges, tactile fine grained linen and paper. Very subdued, low contrast, elegant, matte, refined, almost monochrome. Mostly quiet empty space. No geographic landmarks, no shapes of land masses, no objects, no drawings of trees or buildings, no compass, no circles or emblems, no text, letters, labels or numbers, no grid, no border, NO frame, no folds. This is a flat texture filling the full image.
