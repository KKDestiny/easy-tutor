import React from 'react';
import {
  Activity, AlertCircle, ArrowRight, ArrowUp, ArrowUpRight, Atom, Ban, BarChart3, BookMarked, BookOpen,
  BookText, Bot, Calculator, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, ChevronUp,
  ClipboardCheck, ClipboardList, Clock3, Code2, Copy, Dna, Download, Eye, EyeOff, FileText, FlaskConical, Gauge, Globe2, GraduationCap, GripVertical, HeartPulse, Hourglass, RefreshCw, Rocket, Server, ShieldCheck, Lock,
  LayoutGrid, List, Table2, Mail, Folder, Search, Database, Info,
  House, KeyRound, Lamp, Landmark, Languages, Library, LibraryBig, Link2, ListTree, LogOut, School,
  Medal, MessageCircle, MessagesSquare, Monitor, Moon, Music, NotebookPen, Palette, PencilLine, Star, Gift, Trophy, Crown,
  Plus, Scale, ScrollText, Send, Settings2, SlidersHorizontal, Sparkles, Sun, Target, Trash2, Upload,
  Users, X, Image as ImageIcon, Video as VideoIcon, FolderTree, FolderPlus, Play, Pause, ExternalLink, DownloadCloud, Link2 as LinkIcon, Mic,
  Volume2, Square, Maximize2, Minimize2,
  Route, TrainFront, Hotel, UtensilsCrossed, Trees, MapPin, Camera, Ticket,
} from 'lucide-react';

/* 全站统一图标尺寸与线宽，避免同一界面出现粗细不一的图标。 */
const wrap = (Glyph) => function Icon({ size = 18, strokeWidth = 1.8, ...rest }) {
  return <Glyph size={size} strokeWidth={strokeWidth} aria-hidden="true" focusable="false" {...rest} />;
};

export const IconLamp = wrap(Lamp);
export const IconRoute = wrap(Route);
export const IconTrain = wrap(TrainFront);
export const IconHotel = wrap(Hotel);
export const IconMeal = wrap(UtensilsCrossed);
export const IconTrees = wrap(Trees);
export const IconPin = wrap(MapPin);
export const IconCamera = wrap(Camera);
export const IconTicket = wrap(Ticket);
export const IconSchool = wrap(School);
export const IconDashboard = wrap(BarChart3);
export const IconUsers = wrap(Users);
export const IconBookMarked = wrap(BookMarked);
export const IconLibrary = wrap(Library);
export const IconNotebook = wrap(NotebookPen);
export const IconMessages = wrap(MessagesSquare);
export const IconReport = wrap(ClipboardList);
export const IconHomework = wrap(ClipboardCheck);
export const IconUsage = wrap(Gauge);
export const IconModel = wrap(Bot);
export const IconAudit = wrap(ScrollText);

export const IconHome = wrap(House);
export const IconBookOpen = wrap(BookOpen);
export const IconBooks = wrap(LibraryBig);
export const IconPencil = wrap(PencilLine);
export const IconMedal = wrap(Medal);
export const IconStar = wrap(Star);
export const IconGift = wrap(Gift);
export const IconTrophy = wrap(Trophy);
export const IconCrown = wrap(Crown);
export const IconTarget = wrap(Target);
export const IconFlask = wrap(FlaskConical);

export const IconSun = wrap(Sun);
export const IconMoon = wrap(Moon);
export const IconLogout = wrap(LogOut);
export const IconArrowRight = wrap(ArrowRight);
export const IconArrowUp = wrap(ArrowUp);
export const IconArrowUpRight = wrap(ArrowUpRight);
export const IconCheck = wrap(Check);
export const IconClose = wrap(X);
export const IconPlus = wrap(Plus);
export const IconTrash = wrap(Trash2);
export const IconCheckCircle = wrap(CheckCircle2);
export const IconAlert = wrap(AlertCircle);
export const IconClock = wrap(Clock3);
export const IconTeacher = wrap(GraduationCap);
export const IconSend = wrap(Send);
export const IconMail = wrap(Mail);
export const IconDatabase = wrap(Database);
export const IconMic = wrap(Mic);
export const IconVolume = wrap(Volume2);
export const IconStop = wrap(Square);
export const IconMaximize = wrap(Maximize2);
export const IconMinimize = wrap(Minimize2);
export const IconAsk = wrap(MessageCircle);
export const IconSparkles = wrap(Sparkles);
export const IconUpload = wrap(Upload);
export const IconImage = wrap(ImageIcon);
export const IconVideo = wrap(VideoIcon);
export const IconMusic = wrap(Music);
export const IconFolder = wrap(Folder);
export const IconSearch = wrap(Search);
export const IconFolderTree = wrap(FolderTree);
export const IconFolderPlus = wrap(FolderPlus);
export const IconPlay = wrap(Play);
export const IconExternal = wrap(ExternalLink);
export const IconCloudDownload = wrap(DownloadCloud);
export const IconDownload = wrap(Download);
export const IconLink = wrap(Link2);
export const IconFile = wrap(FileText);
export const IconChevronDown = wrap(ChevronDown);
export const IconChevronUp = wrap(ChevronUp);
export const IconChevronLeft = wrap(ChevronLeft);
export const IconChevronRight = wrap(ChevronRight);
export const IconPalette = wrap(Palette);
export const IconLock = wrap(Lock);
export const IconCalendar = wrap(CalendarDays);
export const IconToc = wrap(ListTree);
export const IconSettings = wrap(Settings2);
export const IconInfo = wrap(Info);
export const IconEye = wrap(Eye);
export const IconEyeOff = wrap(EyeOff);
export const IconGrip = wrap(GripVertical);
export const IconCode = wrap(Code2);
export const IconRocket = wrap(Rocket);
export const IconSliders = wrap(SlidersHorizontal);
export const IconKey = wrap(KeyRound);
export const IconMonitor = wrap(Monitor);
export const IconServer = wrap(Server);
export const IconCopy = wrap(Copy);
export const IconRefresh = wrap(RefreshCw);
export const IconBan = wrap(Ban);
export const IconShield = wrap(ShieldCheck);
export const IconGrid = wrap(LayoutGrid);
export const IconList = wrap(List);
export const IconDetails = wrap(Table2);

const SUBJECT_ICONS = {
  语文: wrap(BookText),
  数学: wrap(Calculator),
  英语: wrap(Languages),
  科学: wrap(FlaskConical),
  科学探究: wrap(FlaskConical),
  健康: wrap(Activity),
  语言: wrap(MessageCircle),
  社会: wrap(Users),
  艺术: wrap(Palette),
  道德与法治: wrap(Scale),
  思想政治: wrap(Landmark),
  历史: wrap(Hourglass),
  地理: wrap(Globe2),
  生物: wrap(Dna),
  物理: wrap(Atom),
  化学: wrap(FlaskConical),
  体育: wrap(Activity),
  音乐: wrap(Music),
  美术: wrap(Palette),
  信息技术: wrap(Monitor),
  心理健康教育: wrap(HeartPulse),
};

const SubjectFallback = wrap(BookOpen);

/** 学科图标按名称匹配，兼容「语文(全)」「道德与法治」等带后缀的写法。 */
export function SubjectIcon({ name, size = 18, ...rest }) {
  const label = String(name || '');
  const key = Object.keys(SUBJECT_ICONS).find((k) => label.includes(k));
  const Glyph = key ? SUBJECT_ICONS[key] : SubjectFallback;
  return <Glyph size={size} {...rest} />;
}

export function TaskIcon({ type, size = 20, ...rest }) {
  const Glyph = type === 'practice' ? IconPencil : type === 'reading' ? IconBooks : IconBookOpen;
  return <Glyph size={size} {...rest} />;
}

export function SpecialIcon({ category, size = 18, ...rest }) {
  const label = String(category || '');
  if (/写作|作文/.test(label)) return <IconPencil size={size} {...rest} />;
  if (/综合|其他/.test(label)) return <IconSparkles size={size} {...rest} />;
  if (/奥数|数学/.test(label)) return <SubjectIcon name="数学" size={size} {...rest} />;
  return <SubjectIcon name={label} size={size} {...rest} />;
}
