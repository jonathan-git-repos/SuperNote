import { useEffect, useState, type ReactNode } from "react";
import {
  Activity,
  Aperture,
  Apple,
  Archive,
  AtSign,
  Award,
  Bed,
  Beer,
  Bell,
  Bike,
  Bluetooth,
  Book,
  BookOpen,
  Bookmark,
  Bot,
  Brain,
  Briefcase,
  Brush,
  Bug,
  Building2,
  Cake,
  Calculator,
  Calendar,
  CalendarDays,
  Camera,
  Candy,
  ChartColumn,
  ChartPie,
  ChefHat,
  CircleAlert,
  CircleCheck,
  CircleHelp,
  Clapperboard,
  ClipboardList,
  Cloud,
  Code,
  Coffee,
  Cog,
  Coins,
  Compass,
  Component,
  Cpu as CpuIcon,
  Cookie,
  Crown,
  CupSoda,
  Database,
  Dices as DicesIcon,
  Disc3,
  Droplet,
  Drum,
  Dumbbell,
  Eye,
  FileText,
  Footprints as FootprintsIcon,
  Film,
  Flag,
  FlaskConical,
  Flame,
  Flower,
  FolderKanban,
  Gamepad2,
  Gem,
  Ghost,
  Gift,
  GitBranch,
  Globe,
  GraduationCap,
  Guitar,
  Hammer,
  Handshake,
  Hash,
  Headphones,
  Heart,
  HeartPulse,
  Home,
  Image as ImageIcon,
  Inbox,
  Info,
  Joystick,
  Key,
  KeyRound,
  Languages as LanguagesIcon,
  Laptop,
  Laugh,
  Layers,
  Leaf,
  Library,
  Lightbulb,
  Link2,
  ListChecks,
  Lock,
  Luggage,
  Map as MapIcon,
  MapPin,
  Medal,
  Megaphone,
  Mic,
  Microscope,
  Monitor,
  Moon,
  Mountain,
  Music,
  Newspaper,
  NotebookPen,
  Package,
  Paintbrush,
  Palette,
  PartyPopper,
  PawPrint,
  PenTool,
  Pencil,
  PiggyBank,
  Pill,
  Pin,
  Pizza,
  Plane,
  Play,
  Plus,
  Presentation,
  Puzzle,
  Radio,
  Receipt,
  Rocket,
  Salad,
  Scale,
  Server,
  Shapes,
  ShieldCheck as ShieldCheckIcon,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Smile,
  Snowflake,
  Sparkles,
  Sprout,
  SquareCheck,
  Star,
  Stethoscope,
  Store,
  Sun,
  Tag,
  Target,
  Telescope,
  Tent,
  Terminal,
  ThumbsUp,
  Ticket,
  Timer,
  TrendingUp,
  TreePine,
  Trophy,
  Truck,
  Tv,
  Utensils,
  Wallet,
  Waves,
  Wifi,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { FolderIconId } from "../types";

export interface FolderIconOption {
  id: FolderIconId;
  label: string;
  Icon: LucideIcon | null; // null = the classic folded-folder glyph
}

export interface FolderIconCategory {
  id: string;
  label: string;
  icons: FolderIconOption[];
}

/** 160 built-in folder icons, grouped into ten categories for the picker. */
export const FOLDER_ICON_CATEGORIES: FolderIconCategory[] = [
  {
    id: "basic",
    label: "常用",
    icons: [
      { id: "folder", label: "文件夹", Icon: null },
      { id: "star", label: "星标", Icon: Star },
      { id: "heart", label: "喜欢", Icon: Heart },
      { id: "flag", label: "旗帜", Icon: Flag },
      { id: "bookmark", label: "书签", Icon: Bookmark },
      { id: "tag", label: "标签", Icon: Tag },
      { id: "pin", label: "置顶", Icon: Pin },
      { id: "bell", label: "提醒", Icon: Bell },
      { id: "circle-check", label: "完成", Icon: CircleCheck },
      { id: "circle-alert", label: "注意", Icon: CircleAlert },
      { id: "circle-help", label: "疑问", Icon: CircleHelp },
      { id: "info", label: "信息", Icon: Info },
      { id: "thumbs-up", label: "推荐", Icon: ThumbsUp },
      { id: "crown", label: "重要", Icon: Crown },
      { id: "gem", label: "珍藏", Icon: Gem },
      { id: "sparkles", label: "灵感", Icon: Sparkles },
    ],
  },
  {
    id: "work",
    label: "工作与项目",
    icons: [
      { id: "briefcase", label: "工作", Icon: Briefcase },
      { id: "rocket", label: "项目", Icon: Rocket },
      { id: "target", label: "目标", Icon: Target },
      { id: "calendar-days", label: "日程", Icon: CalendarDays },
      { id: "calendar", label: "日历", Icon: Calendar },
      { id: "clipboard-list", label: "清单", Icon: ClipboardList },
      { id: "list-checks", label: "任务", Icon: ListChecks },
      { id: "square-check", label: "待办", Icon: SquareCheck },
      { id: "building-2", label: "公司", Icon: Building2 },
      { id: "presentation", label: "汇报", Icon: Presentation },
      { id: "file-text", label: "文档", Icon: FileText },
      { id: "folder-kanban", label: "看板", Icon: FolderKanban },
      { id: "chart-column", label: "数据", Icon: ChartColumn },
      { id: "chart-pie", label: "分析", Icon: ChartPie },
      { id: "trending-up", label: "增长", Icon: TrendingUp },
      { id: "handshake", label: "合作", Icon: Handshake },
    ],
  },
  {
    id: "creative",
    label: "创意与设计",
    icons: [
      { id: "palette", label: "设计", Icon: Palette },
      { id: "pen-tool", label: "矢量", Icon: PenTool },
      { id: "brush", label: "画笔", Icon: Brush },
      { id: "pencil", label: "写作", Icon: Pencil },
      { id: "paintbrush", label: "手绘", Icon: Paintbrush },
      { id: "shapes", label: "形状", Icon: Shapes },
      { id: "layers", label: "图层", Icon: Layers },
      { id: "component", label: "组件", Icon: Component },
      { id: "image", label: "图片", Icon: ImageIcon },
      { id: "camera", label: "摄影", Icon: Camera },
      { id: "aperture", label: "光圈", Icon: Aperture },
      { id: "film", label: "影视", Icon: Film },
      { id: "clapperboard", label: "片场", Icon: Clapperboard },
      { id: "music", label: "音乐", Icon: Music },
      { id: "mic", label: "录音", Icon: Mic },
      { id: "headphones", label: "专注", Icon: Headphones },
    ],
  },
  {
    id: "learn",
    label: "学习与阅读",
    icons: [
      { id: "book-open", label: "阅读", Icon: BookOpen },
      { id: "book", label: "书籍", Icon: Book },
      { id: "library", label: "藏书", Icon: Library },
      { id: "notebook-pen", label: "笔记", Icon: NotebookPen },
      { id: "graduation-cap", label: "学习", Icon: GraduationCap },
      { id: "lightbulb", label: "点子", Icon: Lightbulb },
      { id: "brain", label: "思考", Icon: Brain },
      { id: "languages", label: "语言", Icon: LanguagesIcon },
      { id: "newspaper", label: "报刊", Icon: Newspaper },
      { id: "megaphone", label: "公告", Icon: Megaphone },
      { id: "microscope", label: "研究", Icon: Microscope },
      { id: "flask-conical", label: "实验", Icon: FlaskConical },
      { id: "calculator", label: "计算", Icon: Calculator },
      { id: "globe", label: "世界", Icon: Globe },
      { id: "compass", label: "探索", Icon: Compass },
      { id: "telescope", label: "天文", Icon: Telescope },
    ],
  },
  {
    id: "life",
    label: "生活与美食",
    icons: [
      { id: "home", label: "生活", Icon: Home },
      { id: "coffee", label: "咖啡", Icon: Coffee },
      { id: "cup-soda", label: "饮品", Icon: CupSoda },
      { id: "utensils", label: "美食", Icon: Utensils },
      { id: "chef-hat", label: "下厨", Icon: ChefHat },
      { id: "pizza", label: "披萨", Icon: Pizza },
      { id: "apple", label: "水果", Icon: Apple },
      { id: "cake", label: "甜点", Icon: Cake },
      { id: "cookie", label: "点心", Icon: Cookie },
      { id: "shopping-bag", label: "购物", Icon: ShoppingBag },
      { id: "shopping-cart", label: "采购", Icon: ShoppingCart },
      { id: "gift", label: "礼物", Icon: Gift },
      { id: "shirt", label: "穿搭", Icon: Shirt },
      { id: "paw-print", label: "宠物", Icon: PawPrint },
      { id: "wallet", label: "钱包", Icon: Wallet },
      { id: "piggy-bank", label: "储蓄", Icon: PiggyBank },
    ],
  },
  {
    id: "nature",
    label: "自然与旅行",
    icons: [
      { id: "leaf", label: "自然", Icon: Leaf },
      { id: "sprout", label: "成长", Icon: Sprout },
      { id: "tree-pine", label: "森林", Icon: TreePine },
      { id: "flower", label: "花朵", Icon: Flower },
      { id: "sun", label: "晴天", Icon: Sun },
      { id: "moon", label: "夜晚", Icon: Moon },
      { id: "cloud", label: "云朵", Icon: Cloud },
      { id: "snowflake", label: "冬日", Icon: Snowflake },
      { id: "flame", label: "热门", Icon: Flame },
      { id: "droplet", label: "水滴", Icon: Droplet },
      { id: "mountain", label: "山川", Icon: Mountain },
      { id: "tent", label: "露营", Icon: Tent },
      { id: "map", label: "地图", Icon: MapIcon },
      { id: "map-pin", label: "地点", Icon: MapPin },
      { id: "plane", label: "旅行", Icon: Plane },
      { id: "luggage", label: "行李", Icon: Luggage },
    ],
  },
  {
    id: "sport",
    label: "运动与健康",
    icons: [
      { id: "dumbbell", label: "健身", Icon: Dumbbell },
      { id: "heart-pulse", label: "心率", Icon: HeartPulse },
      { id: "activity", label: "活力", Icon: Activity },
      { id: "footprints", label: "步数", Icon: FootprintsIcon },
      { id: "bike", label: "骑行", Icon: Bike },
      { id: "trophy", label: "奖杯", Icon: Trophy },
      { id: "medal", label: "奖牌", Icon: Medal },
      { id: "timer", label: "计时", Icon: Timer },
      { id: "salad", label: "轻食", Icon: Salad },
      { id: "pill", label: "药品", Icon: Pill },
      { id: "stethoscope", label: "健康", Icon: Stethoscope },
      { id: "bed", label: "睡眠", Icon: Bed },
      { id: "smile", label: "心情", Icon: Smile },
      { id: "laugh", label: "开心", Icon: Laugh },
      { id: "eye", label: "观察", Icon: Eye },
      { id: "waves", label: "水上", Icon: Waves },
    ],
  },
  {
    id: "fun",
    label: "娱乐与收藏",
    icons: [
      { id: "gamepad-2", label: "游戏", Icon: Gamepad2 },
      { id: "dices", label: "桌游", Icon: DicesIcon },
      { id: "puzzle", label: "拼图", Icon: Puzzle },
      { id: "ghost", label: "搞怪", Icon: Ghost },
      { id: "party-popper", label: "派对", Icon: PartyPopper },
      { id: "ticket", label: "票务", Icon: Ticket },
      { id: "guitar", label: "吉他", Icon: Guitar },
      { id: "drum", label: "鼓点", Icon: Drum },
      { id: "disc-3", label: "唱片", Icon: Disc3 },
      { id: "radio", label: "电台", Icon: Radio },
      { id: "tv", label: "电视", Icon: Tv },
      { id: "play", label: "播放", Icon: Play },
      { id: "joystick", label: "街机", Icon: Joystick },
      { id: "candy", label: "糖果", Icon: Candy },
      { id: "award", label: "奖项", Icon: Award },
      { id: "beer", label: "小酌", Icon: Beer },
    ],
  },
  {
    id: "tech",
    label: "科技与工具",
    icons: [
      { id: "code", label: "代码", Icon: Code },
      { id: "terminal", label: "终端", Icon: Terminal },
      { id: "cpu", label: "芯片", Icon: CpuIcon },
      { id: "database", label: "数据库", Icon: Database },
      { id: "server", label: "服务器", Icon: Server },
      { id: "git-branch", label: "分支", Icon: GitBranch },
      { id: "bug", label: "调试", Icon: Bug },
      { id: "shield-check", label: "安全", Icon: ShieldCheckIcon },
      { id: "key-round", label: "密钥", Icon: KeyRound },
      { id: "link-2", label: "链接", Icon: Link2 },
      { id: "wifi", label: "网络", Icon: Wifi },
      { id: "bluetooth", label: "蓝牙", Icon: Bluetooth },
      { id: "smartphone", label: "手机", Icon: Smartphone },
      { id: "laptop", label: "电脑", Icon: Laptop },
      { id: "monitor", label: "显示器", Icon: Monitor },
      { id: "bot", label: "机器人", Icon: Bot },
    ],
  },
  {
    id: "more",
    label: "更多符号",
    icons: [
      { id: "plus", label: "新增", Icon: Plus },
      { id: "hash", label: "序号", Icon: Hash },
      { id: "at-sign", label: "提及", Icon: AtSign },
      { id: "cog", label: "设置", Icon: Cog },
      { id: "wrench", label: "维修", Icon: Wrench },
      { id: "hammer", label: "建造", Icon: Hammer },
      { id: "key", label: "关键", Icon: Key },
      { id: "lock", label: "锁定", Icon: Lock },
      { id: "archive", label: "归档", Icon: Archive },
      { id: "inbox", label: "收件箱", Icon: Inbox },
      { id: "package", label: "包裹", Icon: Package },
      { id: "truck", label: "物流", Icon: Truck },
      { id: "store", label: "商店", Icon: Store },
      { id: "scale", label: "权衡", Icon: Scale },
      { id: "receipt", label: "票据", Icon: Receipt },
      { id: "coins", label: "金币", Icon: Coins },
    ],
  },
];

/** Flat list (useful for lookups and tests). */
export const FOLDER_ICON_OPTIONS: FolderIconOption[] = FOLDER_ICON_CATEGORIES.flatMap((category) => category.icons);

const ICON_MAP = new Map<string, LucideIcon | null>(FOLDER_ICON_OPTIONS.map((option) => [option.id, option.Icon]));

export function folderIconLabel(id: FolderIconId | undefined, hasCustomImage = false): string {
  if (hasCustomImage) return "自定义图片";
  return FOLDER_ICON_OPTIONS.find((option) => option.id === (id ?? "folder"))?.label ?? "文件夹";
}

export function folderCategoryForIcon(id: FolderIconId | undefined): string {
  const wanted = id ?? "folder";
  return FOLDER_ICON_CATEGORIES.find((category) => category.icons.some((icon) => icon.id === wanted))?.id ?? FOLDER_ICON_CATEGORIES[0].id;
}

/** The classic big folder drawing (84×66 viewBox keeps its chunky rounded outline). */
function FolderGlyph() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 84 66" aria-hidden="true" focusable="false">
      <path
        className="folder-shape"
        d="M4.5 13.5A7.5 7.5 0 0 1 12 6h18.6a7 7 0 0 1 5.2 2.3l4.2 4.5a4 4 0 0 0 3 1.3H72a7.5 7.5 0 0 1 7.5 7.5v30A7.5 7.5 0 0 1 72 59.1H12a7.5 7.5 0 0 1-7.5-7.5v-38Z"
      />
    </svg>
  );
}

/* Custom icon images are loaded through the same asset bridge as image cards; cache the data URLs. */
const customAssetCache = new Map<string, string>();

function BuiltinIcon({ icon }: { icon?: FolderIconId }) {
  const Symbol = icon && icon !== "folder" ? ICON_MAP.get(icon) ?? null : null;
  if (!Symbol) return <FolderGlyph />;
  return <Symbol className="folder-symbol" size={74} strokeWidth={1.45} absoluteStrokeWidth={false} aria-hidden="true" focusable="false" />;
}

function FolderCustomImage({ asset, icon }: { asset: string; icon?: FolderIconId }): ReactNode {
  const [src, setSrc] = useState<string | null>(() => customAssetCache.get(asset) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const cached = customAssetCache.get(asset);
    if (cached) {
      setSrc(cached);
      setFailed(false);
      return;
    }
    setSrc(null);
    setFailed(false);
    void window.mila?.assets.read(asset).then((url) => {
      if (cancelled) return;
      if (url) {
        customAssetCache.set(asset, url);
        setSrc(url);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [asset]);

  if (failed) return <BuiltinIcon icon={icon} />;
  if (!src) return <span className="folder-image-loading" aria-hidden="true" />;
  return <img className="folder-image" src={src} alt="" draggable={false} onError={() => setFailed(true)} />;
}

/** Renders the folder tile's icon: custom image if set, otherwise a built-in symbol or the classic folder. */
export function FolderIconView({ icon, asset }: { icon?: FolderIconId; asset?: string }) {
  if (asset) return <FolderCustomImage asset={asset} icon={icon} />;
  return <BuiltinIcon icon={icon} />;
}
