import { tr } from "../lib/i18n";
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
    get label() { return tr("Favorites", "常用"); },
    icons: [
      { id: "folder", get label() { return tr("Folder", "文件夹"); }, Icon: null },
      { id: "star", get label() { return tr("Star", "星标"); }, Icon: Star },
      { id: "heart", get label() { return tr("Heart", "喜欢"); }, Icon: Heart },
      { id: "flag", get label() { return tr("Flag", "旗帜"); }, Icon: Flag },
      { id: "bookmark", get label() { return tr("Bookmark", "书签"); }, Icon: Bookmark },
      { id: "tag", get label() { return tr("Tag", "标签"); }, Icon: Tag },
      { id: "pin", get label() { return tr("Pin", "置顶"); }, Icon: Pin },
      { id: "bell", get label() { return tr("Reminder", "提醒"); }, Icon: Bell },
      { id: "circle-check", get label() { return tr("Done", "完成"); }, Icon: CircleCheck },
      { id: "circle-alert", get label() { return tr("Alert", "注意"); }, Icon: CircleAlert },
      { id: "circle-help", get label() { return tr("Question", "疑问"); }, Icon: CircleHelp },
      { id: "info", get label() { return tr("Info", "信息"); }, Icon: Info },
      { id: "thumbs-up", get label() { return tr("Recommended", "推荐"); }, Icon: ThumbsUp },
      { id: "crown", get label() { return tr("Important", "重要"); }, Icon: Crown },
      { id: "gem", get label() { return tr("Treasure", "珍藏"); }, Icon: Gem },
      { id: "sparkles", get label() { return tr("Inspiration", "灵感"); }, Icon: Sparkles },
    ],
  },
  {
    id: "work",
    get label() { return tr("Work & projects", "工作与项目"); },
    icons: [
      { id: "briefcase", get label() { return tr("Work", "工作"); }, Icon: Briefcase },
      { id: "rocket", get label() { return tr("Project", "项目"); }, Icon: Rocket },
      { id: "target", get label() { return tr("Goal", "目标"); }, Icon: Target },
      { id: "calendar-days", get label() { return tr("Schedule", "日程"); }, Icon: CalendarDays },
      { id: "calendar", get label() { return tr("Calendar", "日历"); }, Icon: Calendar },
      { id: "clipboard-list", get label() { return tr("Checklist", "清单"); }, Icon: ClipboardList },
      { id: "list-checks", get label() { return tr("Task", "任务"); }, Icon: ListChecks },
      { id: "square-check", get label() { return tr("To-do", "待办"); }, Icon: SquareCheck },
      { id: "building-2", get label() { return tr("Company", "公司"); }, Icon: Building2 },
      { id: "presentation", get label() { return tr("Presentation", "汇报"); }, Icon: Presentation },
      { id: "file-text", get label() { return tr("Document", "文档"); }, Icon: FileText },
      { id: "folder-kanban", get label() { return tr("Board", "看板"); }, Icon: FolderKanban },
      { id: "chart-column", get label() { return tr("Data", "数据"); }, Icon: ChartColumn },
      { id: "chart-pie", get label() { return tr("Analysis", "分析"); }, Icon: ChartPie },
      { id: "trending-up", get label() { return tr("Growth", "增长"); }, Icon: TrendingUp },
      { id: "handshake", get label() { return tr("Teamwork", "合作"); }, Icon: Handshake },
    ],
  },
  {
    id: "creative",
    get label() { return tr("Art & design", "创意与设计"); },
    icons: [
      { id: "palette", get label() { return tr("Design", "设计"); }, Icon: Palette },
      { id: "pen-tool", get label() { return tr("Vector", "矢量"); }, Icon: PenTool },
      { id: "brush", get label() { return tr("Brush", "画笔"); }, Icon: Brush },
      { id: "pencil", get label() { return tr("Writing", "写作"); }, Icon: Pencil },
      { id: "paintbrush", get label() { return tr("Sketch", "手绘"); }, Icon: Paintbrush },
      { id: "shapes", get label() { return tr("Shapes", "形状"); }, Icon: Shapes },
      { id: "layers", get label() { return tr("Layers", "图层"); }, Icon: Layers },
      { id: "component", get label() { return tr("Blocks", "组件"); }, Icon: Component },
      { id: "image", get label() { return tr("Image", "图片"); }, Icon: ImageIcon },
      { id: "camera", get label() { return tr("Photography", "摄影"); }, Icon: Camera },
      { id: "aperture", get label() { return tr("Aperture", "光圈"); }, Icon: Aperture },
      { id: "film", get label() { return tr("Film", "影视"); }, Icon: Film },
      { id: "clapperboard", get label() { return tr("Production", "片场"); }, Icon: Clapperboard },
      { id: "music", get label() { return tr("Music", "音乐"); }, Icon: Music },
      { id: "mic", get label() { return tr("Recording", "录音"); }, Icon: Mic },
      { id: "headphones", get label() { return tr("Focus", "专注"); }, Icon: Headphones },
    ],
  },
  {
    id: "learn",
    get label() { return tr("Study & reading", "学习与阅读"); },
    icons: [
      { id: "book-open", get label() { return tr("Reading", "阅读"); }, Icon: BookOpen },
      { id: "book", get label() { return tr("Books", "书籍"); }, Icon: Book },
      { id: "library", get label() { return tr("Library", "藏书"); }, Icon: Library },
      { id: "notebook-pen", get label() { return tr("Note", "笔记"); }, Icon: NotebookPen },
      { id: "graduation-cap", get label() { return tr("Study", "学习"); }, Icon: GraduationCap },
      { id: "lightbulb", get label() { return tr("Idea", "点子"); }, Icon: Lightbulb },
      { id: "brain", get label() { return tr("Thinking", "思考"); }, Icon: Brain },
      { id: "languages", get label() { return tr("Languages", "语言"); }, Icon: LanguagesIcon },
      { id: "newspaper", get label() { return tr("Newspaper", "报刊"); }, Icon: Newspaper },
      { id: "megaphone", get label() { return tr("Notice", "公告"); }, Icon: Megaphone },
      { id: "microscope", get label() { return tr("Research", "研究"); }, Icon: Microscope },
      { id: "flask-conical", get label() { return tr("Experiment", "实验"); }, Icon: FlaskConical },
      { id: "calculator", get label() { return tr("Calculator", "计算"); }, Icon: Calculator },
      { id: "globe", get label() { return tr("World", "世界"); }, Icon: Globe },
      { id: "compass", get label() { return tr("Explore", "探索"); }, Icon: Compass },
      { id: "telescope", get label() { return tr("Astronomy", "天文"); }, Icon: Telescope },
    ],
  },
  {
    id: "life",
    get label() { return tr("Life & food", "生活与美食"); },
    icons: [
      { id: "home", get label() { return tr("Home", "生活"); }, Icon: Home },
      { id: "coffee", get label() { return tr("Coffee", "咖啡"); }, Icon: Coffee },
      { id: "cup-soda", get label() { return tr("Drinks", "饮品"); }, Icon: CupSoda },
      { id: "utensils", get label() { return tr("Food", "美食"); }, Icon: Utensils },
      { id: "chef-hat", get label() { return tr("Cooking", "下厨"); }, Icon: ChefHat },
      { id: "pizza", get label() { return tr("Pizza", "披萨"); }, Icon: Pizza },
      { id: "apple", get label() { return tr("Fruit", "水果"); }, Icon: Apple },
      { id: "cake", get label() { return tr("Dessert", "甜点"); }, Icon: Cake },
      { id: "cookie", get label() { return tr("Snack", "点心"); }, Icon: Cookie },
      { id: "shopping-bag", get label() { return tr("Shopping", "购物"); }, Icon: ShoppingBag },
      { id: "shopping-cart", get label() { return tr("Groceries", "采购"); }, Icon: ShoppingCart },
      { id: "gift", get label() { return tr("Gift", "礼物"); }, Icon: Gift },
      { id: "shirt", get label() { return tr("Fashion", "穿搭"); }, Icon: Shirt },
      { id: "paw-print", get label() { return tr("Pet", "宠物"); }, Icon: PawPrint },
      { id: "wallet", get label() { return tr("Wallet", "钱包"); }, Icon: Wallet },
      { id: "piggy-bank", get label() { return tr("Savings", "储蓄"); }, Icon: PiggyBank },
    ],
  },
  {
    id: "nature",
    get label() { return tr("Nature & travel", "自然与旅行"); },
    icons: [
      { id: "leaf", get label() { return tr("Nature", "自然"); }, Icon: Leaf },
      { id: "sprout", get label() { return tr("Growth", "成长"); }, Icon: Sprout },
      { id: "tree-pine", get label() { return tr("Forest", "森林"); }, Icon: TreePine },
      { id: "flower", get label() { return tr("Flower", "花朵"); }, Icon: Flower },
      { id: "sun", get label() { return tr("Sun", "晴天"); }, Icon: Sun },
      { id: "moon", get label() { return tr("Night", "夜晚"); }, Icon: Moon },
      { id: "cloud", get label() { return tr("Cloud", "云朵"); }, Icon: Cloud },
      { id: "snowflake", get label() { return tr("Winter", "冬日"); }, Icon: Snowflake },
      { id: "flame", get label() { return tr("Trending", "热门"); }, Icon: Flame },
      { id: "droplet", get label() { return tr("Water", "水滴"); }, Icon: Droplet },
      { id: "mountain", get label() { return tr("Mountains", "山川"); }, Icon: Mountain },
      { id: "tent", get label() { return tr("Camping", "露营"); }, Icon: Tent },
      { id: "map", get label() { return tr("Map", "地图"); }, Icon: MapIcon },
      { id: "map-pin", get label() { return tr("Location", "地点"); }, Icon: MapPin },
      { id: "plane", get label() { return tr("Travel", "旅行"); }, Icon: Plane },
      { id: "luggage", get label() { return tr("Luggage", "行李"); }, Icon: Luggage },
    ],
  },
  {
    id: "sport",
    get label() { return tr("Sports & health", "运动与健康"); },
    icons: [
      { id: "dumbbell", get label() { return tr("Fitness", "健身"); }, Icon: Dumbbell },
      { id: "heart-pulse", get label() { return tr("Heart rate", "心率"); }, Icon: HeartPulse },
      { id: "activity", get label() { return tr("Energy", "活力"); }, Icon: Activity },
      { id: "footprints", get label() { return tr("Steps", "步数"); }, Icon: FootprintsIcon },
      { id: "bike", get label() { return tr("Cycling", "骑行"); }, Icon: Bike },
      { id: "trophy", get label() { return tr("Trophy", "奖杯"); }, Icon: Trophy },
      { id: "medal", get label() { return tr("Medal", "奖牌"); }, Icon: Medal },
      { id: "timer", get label() { return tr("Timer", "计时"); }, Icon: Timer },
      { id: "salad", get label() { return tr("Salad", "轻食"); }, Icon: Salad },
      { id: "pill", get label() { return tr("Medicine", "药品"); }, Icon: Pill },
      { id: "stethoscope", get label() { return tr("Health", "健康"); }, Icon: Stethoscope },
      { id: "bed", get label() { return tr("Sleep", "睡眠"); }, Icon: Bed },
      { id: "smile", get label() { return tr("Mood", "心情"); }, Icon: Smile },
      { id: "laugh", get label() { return tr("Happy", "开心"); }, Icon: Laugh },
      { id: "eye", get label() { return tr("Observe", "观察"); }, Icon: Eye },
      { id: "waves", get label() { return tr("Swimming", "水上"); }, Icon: Waves },
    ],
  },
  {
    id: "fun",
    get label() { return tr("Leisure & hobbies", "娱乐与收藏"); },
    icons: [
      { id: "gamepad-2", get label() { return tr("Games", "游戏"); }, Icon: Gamepad2 },
      { id: "dices", get label() { return tr("Board games", "桌游"); }, Icon: DicesIcon },
      { id: "puzzle", get label() { return tr("Puzzle", "拼图"); }, Icon: Puzzle },
      { id: "ghost", get label() { return tr("Fun", "搞怪"); }, Icon: Ghost },
      { id: "party-popper", get label() { return tr("Party", "派对"); }, Icon: PartyPopper },
      { id: "ticket", get label() { return tr("Tickets", "票务"); }, Icon: Ticket },
      { id: "guitar", get label() { return tr("Guitar", "吉他"); }, Icon: Guitar },
      { id: "drum", get label() { return tr("Drums", "鼓点"); }, Icon: Drum },
      { id: "disc-3", get label() { return tr("Record", "唱片"); }, Icon: Disc3 },
      { id: "radio", get label() { return tr("Radio", "电台"); }, Icon: Radio },
      { id: "tv", get label() { return tr("TV", "电视"); }, Icon: Tv },
      { id: "play", get label() { return tr("Play", "播放"); }, Icon: Play },
      { id: "joystick", get label() { return tr("Arcade", "街机"); }, Icon: Joystick },
      { id: "candy", get label() { return tr("Candy", "糖果"); }, Icon: Candy },
      { id: "award", get label() { return tr("Award", "奖项"); }, Icon: Award },
      { id: "beer", get label() { return tr("Beer", "小酌"); }, Icon: Beer },
    ],
  },
  {
    id: "tech",
    get label() { return tr("Tech & tools", "科技与工具"); },
    icons: [
      { id: "code", get label() { return tr("Code", "代码"); }, Icon: Code },
      { id: "terminal", get label() { return tr("Terminal", "终端"); }, Icon: Terminal },
      { id: "cpu", get label() { return tr("Chip", "芯片"); }, Icon: CpuIcon },
      { id: "database", get label() { return tr("Database", "数据库"); }, Icon: Database },
      { id: "server", get label() { return tr("Server", "服务器"); }, Icon: Server },
      { id: "git-branch", get label() { return tr("Branch", "分支"); }, Icon: GitBranch },
      { id: "bug", get label() { return tr("Debug", "调试"); }, Icon: Bug },
      { id: "shield-check", get label() { return tr("Security", "安全"); }, Icon: ShieldCheckIcon },
      { id: "key-round", get label() { return tr("Key", "密钥"); }, Icon: KeyRound },
      { id: "link-2", get label() { return tr("Link", "链接"); }, Icon: Link2 },
      { id: "wifi", get label() { return tr("Network", "网络"); }, Icon: Wifi },
      { id: "bluetooth", get label() { return tr("Bluetooth", "蓝牙"); }, Icon: Bluetooth },
      { id: "smartphone", get label() { return tr("Phone", "手机"); }, Icon: Smartphone },
      { id: "laptop", get label() { return tr("Computer", "电脑"); }, Icon: Laptop },
      { id: "monitor", get label() { return tr("Monitor", "显示器"); }, Icon: Monitor },
      { id: "bot", get label() { return tr("Robot", "机器人"); }, Icon: Bot },
    ],
  },
  {
    id: "more",
    get label() { return tr("More symbols", "更多符号"); },
    icons: [
      { id: "plus", get label() { return tr("Add", "新增"); }, Icon: Plus },
      { id: "hash", get label() { return tr("Number", "序号"); }, Icon: Hash },
      { id: "at-sign", get label() { return tr("Mention", "提及"); }, Icon: AtSign },
      { id: "cog", get label() { return tr("Settings", "设置"); }, Icon: Cog },
      { id: "wrench", get label() { return tr("Repair", "维修"); }, Icon: Wrench },
      { id: "hammer", get label() { return tr("Build", "建造"); }, Icon: Hammer },
      { id: "key", get label() { return tr("Key point", "关键"); }, Icon: Key },
      { id: "lock", get label() { return tr("Lock", "锁定"); }, Icon: Lock },
      { id: "archive", get label() { return tr("Archive", "归档"); }, Icon: Archive },
      { id: "inbox", get label() { return tr("Inbox", "收件箱"); }, Icon: Inbox },
      { id: "package", get label() { return tr("Package", "包裹"); }, Icon: Package },
      { id: "truck", get label() { return tr("Shipping", "物流"); }, Icon: Truck },
      { id: "store", get label() { return tr("Store", "商店"); }, Icon: Store },
      { id: "scale", get label() { return tr("Balance", "权衡"); }, Icon: Scale },
      { id: "receipt", get label() { return tr("Receipt", "票据"); }, Icon: Receipt },
      { id: "coins", get label() { return tr("Coins", "金币"); }, Icon: Coins },
    ],
  },
];

/** Flat list (useful for lookups and tests). */
export const FOLDER_ICON_OPTIONS: FolderIconOption[] = FOLDER_ICON_CATEGORIES.flatMap((category) => category.icons);

const ICON_MAP = new Map<string, LucideIcon | null>(FOLDER_ICON_OPTIONS.map((option) => [option.id, option.Icon]));

export function folderIconLabel(id: FolderIconId | undefined, hasCustomImage = false): string {
  if (hasCustomImage) return tr("Custom image", "自定义图片");
  return FOLDER_ICON_OPTIONS.find((option) => option.id === (id ?? "folder"))?.label ?? tr("Folder", "文件夹");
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
