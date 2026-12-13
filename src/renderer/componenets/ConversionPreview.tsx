import { tx } from '../../interfaceLanguage';
import { useEffect, useRef, useState } from 'react';
import type ThumbnailQueue from '../generation/thumbnailQueue';

interface Props {
  file?: File;
  projectId?: string;
  imageId?: string;
  name: string;
  queue: ThumbnailQueue;
}

export default function ConversionPreview({ file, projectId, imageId, name, queue }: Props) {
  const frame = useRef<HTMLSpanElement>(null);
  const [url, setURL] = useState('');
  useEffect(() => {
    const target = frame.current;
    if (!target) return undefined;
    let controller: AbortController;
    let objectURL = '';
    function clear() {
      controller?.abort();
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = '';
    }
    async function show(signal: AbortSignal) {
      let blob: Blob;
      if (file && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        blob = file;
      } else if (projectId && imageId) {
        const reply = await queue.read(() => window.electron.generation.image(projectId, imageId), signal);
        if (!reply.ok || signal.aborted) return;
        blob = new Blob([Uint8Array.from(reply.value)], { type: 'image/png' });
      } else return;
      objectURL = URL.createObjectURL(blob);
      setURL(objectURL);
    }
    const observer = new IntersectionObserver(([entry]) => {
      clear();
      setURL('');
      if (entry.isIntersecting) {
        controller = new AbortController();
        show(controller.signal).catch(() => { /* The input name remains visible. */ });
      }
    }, { root: target.closest('ul') });
    observer.observe(target);
    return () => { observer.disconnect(); clear(); };
  }, [file, projectId, imageId, queue]);
  return <span ref={frame} className="ic-preview">{url && <img src={url} alt={name + tx(' 미리보기')} />}</span>;
}
