import React, { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { useToast } from '../../components.jsx';
import { highlightCode, langFromPath } from '../../utils/highlight.js';
import FileTree from './FileTree.jsx';

/**
 * 源码页签：文件树 + 只读代码。默认打开 index.html；内容按版本 + 路径按需读取。
 * 不在这里做编辑，避免把「预览源码」变成另一个编辑器。
 */
export default function SourceViewer({ appId, version, initialPath = '' }) {
  const toast = useToast();
  const files = version?.files || [];
  const [activePath, setActivePath] = useState('');
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!files.length) { setActivePath(''); return; }
    setActivePath(files.some((f) => f.path === 'index.html') ? 'index.html' : files[0].path);
  }, [version?.id]);

  useEffect(() => {
    if (initialPath && files.some((f) => f.path === initialPath)) setActivePath(initialPath);
  }, [initialPath, version?.id]);

  useEffect(() => {
    if (!appId || !version || !activePath) { setContent(''); return undefined; }
    let alive = true;
    setLoading(true);
    api.aiAppFile(appId, version.id, activePath)
      .then((out) => { if (alive) setContent(out.content || ''); })
      .catch((e) => { if (alive) { setContent(''); toast(e.message); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [appId, version?.id, activePath, toast]);

  if (!version) {
    return <div className="apps-src"><p className="apps-src-none">没有可看的版本。</p></div>;
  }

  const lang = langFromPath(activePath);
  return (
    <div className="apps-src">
      <FileTree
        files={files}
        activePath={activePath}
        onSelect={setActivePath}
        versionId={version.id}
      />
      <div className="apps-src-body">
        {loading ? <p className="apps-src-none">读取中…</p> : (
          <pre className="apps-src-pre">
            <code
              className={`language-${lang}`}
              dangerouslySetInnerHTML={{ __html: highlightCode(content, lang) }}
            />
          </pre>
        )}
      </div>
    </div>
  );
}
