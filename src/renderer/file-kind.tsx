import { t } from '../shared/i18n';
import type { FileResult } from '../shared/everything';
import {
  Folder,
  File,
  FileText,
  FileImage,
  FileAudio,
  FileVideo,
  FileArchive,
  FileCode,
  AppWindow,
  FileSpreadsheet,
  Presentation,
} from 'lucide-react';

const groups: [string, () => string, string, typeof File][] = [
  ['image', () => t('图片'), 'png jpg jpeg gif webp svg ico bmp tif tiff heic avif', FileImage],
  ['audio', () => t('音频'), 'mp3 wav flac aac ogg m4a wma opus', FileAudio],
  ['video', () => t('视频'), 'mp4 mkv mov avi webm wmv m4v mts m2ts', FileVideo],
  ['archive', () => t('压缩包'), 'zip rar 7z tar gz bz2 xz tgz', FileArchive],
  ['sheet', () => t('电子表格'), 'xls xlsx csv tsv ods', FileSpreadsheet],
  ['slides', () => t('演示文稿'), 'ppt pptx odp key', Presentation],
  ['document', () => t('文档'), 'pdf doc docx odt rtf txt md log epub', FileText],
  [
    'code',
    () => t('代码 / 配置'),
    'js jsx ts tsx json html css scss py rs go java c h cpp cs sh ps1 bat cmd yml yaml toml xml sql vue svelte ini',
    FileCode,
  ],
  ['app', () => t('应用程序'), 'exe msi app dmg pkg deb rpm com', AppWindow],
];
const byExtension = new Map<string, { kind: string; label: () => string; Icon: typeof File }>();
for (const [kind, label, extensions, Icon] of groups) {
  for (const extension of extensions.split(' ')) byExtension.set(extension, { kind, label, Icon });
}

export function fileKind(name: string, directory: boolean) {
  if (directory) return { kind: 'folder', label: t('文件夹'), Icon: Folder };
  const dot = name.lastIndexOf('.');
  const extension = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  const match = byExtension.get(extension);
  return match
    ? { kind: match.kind, label: `${match.label()} (.${extension})`, Icon: match.Icon }
    : {
        kind: 'unknown',
        label: extension ? t('{{v0}} 文件', { v0: extension.toUpperCase() }) : t('文件'),
        Icon: File,
      };
}
export function fileTarget(file: Pick<FileResult, 'name' | 'directory'>, mac: boolean) {
  if (mac && file.directory && /\.app$/i.test(file.name))
    return {
      kind: 'app',
      label: t('应用程序'),
      Icon: AppWindow,
      browse: false,
      actionLabel: t('打开应用'),
    };
  return {
    ...fileKind(file.name, file.directory),
    browse: file.directory,
    actionLabel: file.directory ? t('浏览文件夹') : t('打开文件'),
  };
}
export function FileIcon({
  type: { kind, label, Icon },
  size = 24,
}: {
  type: ReturnType<typeof fileKind>;
  size?: number;
}) {
  return (
    <span className={'file-kind file-kind-' + kind} data-file-kind={kind} title={label}>
      <Icon size={size} aria-hidden="true" />
    </span>
  );
}
