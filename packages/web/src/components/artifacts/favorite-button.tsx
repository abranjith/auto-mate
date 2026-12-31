import { useRef } from 'react';
import { artifactName, type ArtifactView } from '@automate/core';
import { useSetFavorite } from '../../api/results-queries';
import { ds } from '../../design-system/tokens';

/** The star that marks an output as a favorite. It changes only once the server has saved the mark (UX-050). */
export function FavoriteButton({ artifact }: { artifact: ArtifactView }) {
  const favorite = useSetFavorite(artifact);
  const sending = useRef(false);
  const toggle = () => {
    if (sending.current) return;
    sending.current = true;
    favorite.mutate(!artifact.favorite, { onSettled: () => { sending.current = false; } });
  };
  return <>
    <button type="button" className={ds.star} aria-pressed={artifact.favorite} aria-label={`Favorite: ${artifactName(artifact)}`} onClick={toggle}><span aria-hidden="true">{artifact.favorite ? '★' : '☆'}</span></button>
    {favorite.isError ? <span role="alert" className={ds.statusDanger}>{favorite.error.message}</span> : null}
  </>;
}
