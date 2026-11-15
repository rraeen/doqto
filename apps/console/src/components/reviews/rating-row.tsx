import { RATING_DIMENSIONS, type RatingDimension, type ReviewRatings } from '@doqto/shared';

/** The five ratings of a review as small labelled numbers (`Wait time 4/5`). */
export function RatingRow({
  ratings,
  labels,
}: {
  ratings: ReviewRatings;
  labels: Record<RatingDimension, string>;
}) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
      {RATING_DIMENSIONS.map((d) => (
        <li key={d}>
          {labels[d]} <span className="font-semibold text-ink">{ratings[d]}/5</span>
        </li>
      ))}
    </ul>
  );
}
