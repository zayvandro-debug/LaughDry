/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { isFirestoreMediaRef, resolveMediaSource } from '../services/storageService';

interface CloudImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  fallbackSrc?: string;
}

export function CloudImage({
  src,
  fallbackSrc,
  alt = '',
  className = '',
  onError,
  ...rest
}: CloudImageProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string>(() => {
    if (!src) return fallbackSrc || '';
    if (isFirestoreMediaRef(src)) return fallbackSrc || '';
    return src;
  });

  useEffect(() => {
    let active = true;

    if (!src || !src.trim()) {
      setResolvedSrc(fallbackSrc || '');
      return;
    }

    if (!isFirestoreMediaRef(src)) {
      setResolvedSrc(src);
      return;
    }

    const load = (force = false) => {
      resolveMediaSource(src, force).then((res) => {
        if (!active) return;
        if (res) {
          setResolvedSrc(res);
        } else if (fallbackSrc) {
          setResolvedSrc(fallbackSrc);
        } else {
          setResolvedSrc('');
        }
      });
    };

    load(false);

    const handleMediaUpdated = (e: Event) => {
      const updatedUri = (e as CustomEvent)?.detail?.mediaUri;
      if (!updatedUri || updatedUri === src.trim()) {
        load(false);
      }
    };
    window.addEventListener('laughdry_media_updated', handleMediaUpdated);

    return () => {
      active = false;
      window.removeEventListener('laughdry_media_updated', handleMediaUpdated);
    };
  }, [src, fallbackSrc]);

  if (!resolvedSrc) {
    return null;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      onError={(e) => {
        if (fallbackSrc && resolvedSrc !== fallbackSrc) {
          setResolvedSrc(fallbackSrc);
        }
        onError?.(e);
      }}
      {...rest}
    />
  );
}

export default CloudImage;

