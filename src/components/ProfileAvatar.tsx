import { useId } from 'react';
import {
  AVATAR_CHARACTERS,
  type AvatarStyleId,
  type CharacterAvatarSpec,
} from './uiTypes';

function CharacterAvatarSvg({
  spec,
  accentColor,
}: {
  spec: CharacterAvatarSpec;
  accentColor: string;
}) {
  const clipId = useId();
  const isGirl = spec.gender === 'girl';

  return (
    <svg viewBox="0 0 100 100" className="h-full w-full" aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <circle cx="50" cy="50" r="50" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        {/* Soft studio pastel circular backdrop */}
        <circle cx="50" cy="50" r="50" fill="#FFF4F0" />
        <circle cx="50" cy="50" r="50" fill={accentColor} fillOpacity="0.28" />
        <circle cx="38" cy="28" r="30" fill="#FFFFFF" fillOpacity="0.24" />

        {/* Back Hair Layers */}
        {spec.hairVariant === 'sleek-bob' ? (
          <path
            d="M20 53 C19 25, 32 14, 50 14 C68 14, 81 25, 80 53 C80 65, 75 73, 68 75 L32 75 C25 73, 20 65, 20 53 Z"
            fill={spec.hair}
          />
        ) : null}

        {spec.hairVariant === 'long-wavy' ? (
          <path
            d="M18 55 C17 24, 31 13, 50 13 C69 13, 83 24, 82 55 C84 68, 80 82, 74 89 L26 89 C20 82, 16 68, 18 55 Z"
            fill={spec.hair}
          />
        ) : null}

        {spec.hairVariant === 'top-bun' ? (
          <>
            <circle cx="50" cy="14.5" r="11.5" fill={spec.hair} />
            <path
              d="M41 21 Q50 24.5 59 21"
              fill="none"
              stroke="#D7193F"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <path
              d="M24 48 C24 26, 35 18, 50 18 C65 18, 76 26, 76 48 L72 60 L28 60 Z"
              fill={spec.hair}
            />
          </>
        ) : null}

        {spec.hairVariant === 'high-ponytail' ? (
          <>
            <path
              d="M52 16 C69 11, 83 23, 82 44 C82 55, 77 63, 72 66 L64 46 Z"
              fill={spec.hair}
            />
            <circle cx="56" cy="19" r="3" fill="#FDE68A" />
            <path
              d="M25 48 C24 26, 35 17, 50 17 C65 17, 76 26, 75 48 L70 59 L30 59 Z"
              fill={spec.hair}
            />
          </>
        ) : null}

        {/* Shoulders & Outfit */}
        <path
          d="M14 103 C16 78.5, 32 73.5, 50 73.5 C68 73.5, 84 78.5, 86 103 Z"
          fill={spec.shirt}
        />
        <path
          d="M38 74.5 Q50 83.5 62 74.5"
          fill="none"
          stroke={spec.shirtTrim}
          strokeWidth="3"
          strokeLinecap="round"
        />
        {spec.hasHoodieStrings ? (
          <g stroke="#FFFFFF" strokeOpacity="0.88" strokeWidth="1.9" strokeLinecap="round">
            <path d="M43.5 79 V90" />
            <path d="M56.5 79 V89" />
          </g>
        ) : null}

        {/* Neck & Chin Shadow */}
        <rect x="42" y="61" width="16" height="16" rx="8" fill={spec.skinShadow} />

        {/* Ears & Optional Earrings */}
        <ellipse cx="26.5" cy="48.5" rx="4.2" ry="5.6" fill={spec.skinShadow} />
        <ellipse cx="73.5" cy="48.5" rx="4.2" ry="5.6" fill={spec.skinShadow} />
        {spec.hasEarrings ? (
          <g fill="#FBBF24">
            <circle cx="26.5" cy="54.2" r="2.1" />
            <circle cx="73.5" cy="54.2" r="2.1" />
          </g>
        ) : null}

        {/* Sculpted Soft Face Silhouette */}
        <path
          d="M28 42 C28 24, 37 19, 50 19 C63 19, 72 24, 72 42 C72 58.5, 63 70, 50 70 C37 70, 28 58.5, 28 42 Z"
          fill={spec.skin}
        />

        {/* Hair Front Silhouettes */}
        {spec.hairVariant === 'crop-fade' ? (
          <g>
            <path
              d="M26.5 41 C26 23, 35.5 15.5, 50 15.5 C64.5 15.5, 74 23, 73.5 41 C71.5 33, 66 28.5, 58 28.5 L42 28.5 C34 28.5, 28.5 33, 26.5 41 Z"
              fill={spec.hair}
            />
            <path
              d="M39 20.5 Q50 18 61 20.5"
              fill="none"
              stroke={spec.hairHighlight}
              strokeWidth="2"
              strokeLinecap="round"
              strokeOpacity="0.65"
            />
          </g>
        ) : null}

        {spec.hairVariant === 'tousled' ? (
          <path
            d="M25.5 43 C24.5 22, 35 14, 51 14 C66 14, 75.5 23, 74 42 C71 33, 64 29, 54 31 C45 33, 35 28, 25.5 43 Z"
            fill={spec.hair}
          />
        ) : null}

        {spec.hairVariant === 'cap' ? (
          <g>
            <path
              d="M25.5 37 C25.5 21, 36.5 14.5, 50 14.5 C63.5 14.5, 74.5 21, 74.5 37 Z"
              fill="#D7193F"
            />
            <path d="M24 35.5 Q50 29.5 81 36.5 Q76 40.5 24 38.5 Z" fill="#981032" />
            <circle cx="50" cy="25.5" r="3.6" fill="#FFFFFF" fillOpacity="0.92" />
          </g>
        ) : null}

        {spec.hairVariant === 'curly-taper' ? (
          <g fill={spec.hair}>
            <circle cx="35.5" cy="23.5" r="9.2" />
            <circle cx="50" cy="19.5" r="10.8" />
            <circle cx="64.5" cy="23.5" r="9.2" />
            <circle cx="29.5" cy="33.5" r="6" />
            <circle cx="70.5" cy="33.5" r="6" />
          </g>
        ) : null}

        {spec.hairVariant === 'sleek-bob' || spec.hairVariant === 'long-wavy' ? (
          <g>
            <path
              d="M26 42 C26.5 23, 36 16, 50 16 C64 16, 73.5 23, 74 42 C67.5 31, 59 27.5, 50 32.5 C41 27.5, 32.5 31, 26 42 Z"
              fill={spec.hair}
            />
            <path
              d="M36 22 Q45 19.5 53 21"
              fill="none"
              stroke={spec.hairHighlight}
              strokeWidth="2"
              strokeLinecap="round"
              strokeOpacity="0.55"
            />
          </g>
        ) : null}

        {spec.hairVariant === 'top-bun' || spec.hairVariant === 'high-ponytail' ? (
          <path
            d="M26.5 41.5 C27 23, 37 17, 50 17 C63 17, 73 23, 73.5 41.5 C66 31.5, 57 29.5, 50 31 C43 29.5, 34 31.5, 26.5 41.5 Z"
            fill={spec.hair}
          />
        ) : null}

        {/* Eyebrows */}
        <path
          d={isGirl ? 'M35 39 Q39.5 36.8 44 38.8' : 'M34.5 38.5 Q39.5 36 44.5 38.5'}
          fill="none"
          stroke={spec.hair}
          strokeWidth={isGirl ? 2.1 : 2.5}
          strokeLinecap="round"
        />
        <path
          d={isGirl ? 'M56 38.8 Q60.5 36.8 65 39' : 'M55.5 38.5 Q60.5 36 65.5 38.5'}
          fill="none"
          stroke={spec.hair}
          strokeWidth={isGirl ? 2.1 : 2.5}
          strokeLinecap="round"
        />

        {/* Expressive Eyes + Subtle Eyelash Accent for Girls */}
        {[39.5, 60.5].map((cx, idx) => (
          <g key={cx}>
            <ellipse cx={cx} cy="46.5" rx="4.4" ry="5.1" fill="#FFFFFF" />
            <circle cx={cx} cy="46.9" r="3" fill={spec.eyeIris} />
            <circle cx={cx} cy="47.1" r="1.55" fill="#141414" />
            <circle cx={cx + 1.05} cy="45.2" r="1.1" fill="#FFFFFF" />
            <circle cx={cx - 0.9} cy="48.1" r="0.45" fill="#FFFFFF" fillOpacity="0.85" />
            {isGirl ? (
              <path
                d={
                  idx === 0
                    ? 'M34.2 43.2 Q38.5 40.8 43.6 43'
                    : 'M56.4 43 Q61.5 40.8 65.8 43.2'
                }
                fill="none"
                stroke="#251713"
                strokeWidth="1.45"
                strokeLinecap="round"
              />
            ) : null}
          </g>
        ))}

        {/* Glasses */}
        {spec.hasGlasses ? (
          <g stroke={spec.glassesTone ?? '#1F2430'} strokeWidth="2" fill="none">
            <circle cx="39.5" cy="46.5" r="7.2" />
            <circle cx="60.5" cy="46.5" r="7.2" />
            <path d="M46.7 46.5 H53.3" />
            <path d="M28 45 L32.2 46" />
            <path d="M67.8 46 L72 45" />
          </g>
        ) : null}

        {/* Soft Rosy Blush */}
        {spec.hasBlush ? (
          <>
            <ellipse cx="34.5" cy="54" rx="3.8" ry="2" fill="#F43F5E" fillOpacity="0.28" />
            <ellipse cx="65.5" cy="54" rx="3.8" ry="2" fill="#F43F5E" fillOpacity="0.28" />
          </>
        ) : null}

        {/* Delicate Nose */}
        <path
          d="M48.6 52.5 Q50 54 51.4 52.5"
          fill="none"
          stroke={spec.skinShadow}
          strokeWidth="1.8"
          strokeLinecap="round"
        />

        {/* Beard & Smile vs Clean Smile */}
        {spec.hasBeard ? (
          <>
            <path
              d="M28.2 47.5 C27.8 64.5, 36.8 72, 50 72 C63.2 72, 72.2 64.5, 71.8 47.5 C69.5 52.5, 65.5 55.5, 60.5 55.5 C55 55.5, 53.8 54, 50 54 C46.2 54, 45 55.5, 39.5 55.5 C34.5 55.5, 30.5 52.5, 28.2 47.5 Z"
              fill={spec.hair}
            />
            <path
              d="M44.5 59 Q50 63.2 55.5 59 Z"
              fill={spec.lipColor ?? '#EF8B7E'}
            />
          </>
        ) : (
          <path
            d="M44.5 59 Q50 63.2 55.5 59"
            fill="none"
            stroke={spec.lipColor ?? '#4A281E'}
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        )}
      </g>
    </svg>
  );
}

export function ProfileAvatarBadge({
  color,
  styleId,
  className = 'h-8 w-8',
}: {
  color: string;
  styleId: AvatarStyleId;
  className?: string;
}) {
  const charSpec =
    AVATAR_CHARACTERS.find((item) => item.id === styleId) ?? AVATAR_CHARACTERS[0];

  return (
    <span
      className={`flex shrink-0 items-center justify-center overflow-hidden rounded-full shadow-xs ring-1 ring-black/10 dark:ring-white/15 ${className}`}
    >
      <CharacterAvatarSvg spec={charSpec} accentColor={color} />
    </span>
  );
}
