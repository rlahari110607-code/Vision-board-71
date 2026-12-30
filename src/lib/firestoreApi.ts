import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  setDoc,
  updateDoc,
} from 'firebase/firestore/lite';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  FIELD_LIMITS,
  type ActivityItem,
  type AppNotification,
  type BoardAsset,
  type BoardElement,
  type Goal,
  type LanguageCode,
  type PublicBoardSnapshot,
  type QuoteItem,
  type Reminder,
  type ThemeMode,
  type UserProfile,
  type VisionBoard,
} from '../types/models.ts';

function uid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function createId(prefix = ''): string {
  const raw = uid();
  return prefix ? `${prefix}_${raw}` : raw;
}

export function clampStr(value: string | undefined | null, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

export function isSafeMediaUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith('/src/assets/images/')) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeElements(elements: BoardElement[]): BoardElement[] {
  return elements.slice(0, FIELD_LIMITS.maxElements).map((el, index) => {
    const cleanStyle = Object.fromEntries(
      Object.entries(el.style ?? {}).filter(([, value]) => value !== undefined),
    ) as BoardElement['style'];
    const base: BoardElement = {
      id: el.id || createId('el'),
      type: el.type,
      content:
        el.type === 'image'
          ? (el.assetId ? '' : isSafeMediaUrl(el.content) ? el.content.slice(0, 600) : '')
          : String(el.content ?? '').slice(0, 800),
      x: Number.isFinite(el.x) ? Math.round(el.x) : 40,
      y: Number.isFinite(el.y) ? Math.round(el.y) : 40,
      width: Number.isFinite(el.width) ? Math.max(48, Math.min(920, Math.round(el.width))) : 220,
      height: Number.isFinite(el.height) ? Math.max(40, Math.min(680, Math.round(el.height))) : 120,
      zIndex: Number.isFinite(el.zIndex) ? Math.round(el.zIndex) : index + 1,
      style: cleanStyle,
    };
    if (el.subtext) {
      base.subtext = String(el.subtext).slice(0, 180);
    }
    if (el.assetId) {
      base.assetId = String(el.assetId).slice(0, 80);
    }
    return base;
  });
}

// ---------- Profile ----------
function isTransientNetworkError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('the client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('network')
  );
}

async function withTransientRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (error) {
      if (!isTransientNetworkError(error) || attempt >= retries) {
        throw error;
      }
      const delayMs = attempt === 0 ? 600 : 1400;
      attempt += 1;
      await new Promise((resolve) => window.setTimeout(resolve, delayMs));
    }
  }
}

export async function fetchOrCreateProfile(params: {
  uid: string;
  email: string;
  fullName: string;
  avatarUrl: string;
  defaultLang: LanguageCode;
  defaultTheme: ThemeMode;
}): Promise<UserProfile> {
  const path = `users/${params.uid}`;
  const ref = doc(db, 'users', params.uid);
  let snap;
  try {
    snap = await withTransientRetry(() => getDoc(ref));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
  if (snap.exists()) {
    return snap.data() as UserProfile;
  }
  const now = new Date().toISOString();
  const profile: UserProfile = {
    uid: params.uid,
    fullName: clampStr(params.fullName || 'Dreamer', FIELD_LIMITS.fullName),
    email: clampStr(params.email, FIELD_LIMITS.email),
    avatarUrl: isSafeMediaUrl(params.avatarUrl) ? clampStr(params.avatarUrl, FIELD_LIMITS.avatarUrl) : '',
    preferredLanguage: params.defaultLang,
    theme: params.defaultTheme,
    dailyAffirmation: 'I am building a calm, meaningful, and purposeful life step by step.',
    notificationPrefs: {
      inApp: true,
      push: false,
      email: false,
      dailyDigestTime: '09:00',
    },
    createdAt: now,
    updatedAt: now,
  };
  try {
    await withTransientRetry(() => setDoc(ref, profile));
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProfileDoc(userId: string, patch: Partial<UserProfile>): Promise<void> {
  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      ...(patch.fullName !== undefined ? { fullName: clampStr(patch.fullName, FIELD_LIMITS.fullName) } : {}),
      ...(patch.preferredLanguage !== undefined ? { preferredLanguage: patch.preferredLanguage } : {}),
      ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
      ...(patch.dailyAffirmation !== undefined
        ? { dailyAffirmation: clampStr(patch.dailyAffirmation, FIELD_LIMITS.affirmation) }
        : {}),
      ...(patch.notificationPrefs !== undefined ? { notificationPrefs: patch.notificationPrefs } : {}),
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// ---------- Activity Log ----------
export async function logActivity(userId: string, activityType: string, description: string): Promise<void> {
  const id = createId('act');
  const path = `users/${userId}/activities/${id}`;
  try {
    const item: ActivityItem = {
      id,
      userId,
      activityType: clampStr(activityType, 60),
      description: clampStr(description, FIELD_LIMITS.activityDesc),
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, 'users', userId, 'activities', id), item);
  } catch {
    // Non-blocking activity log failure should not break user action
  }
}

export async function listActivities(userId: string): Promise<ActivityItem[]> {
  const path = `users/${userId}/activities`;
  try {
    const snap = await withTransientRetry(() =>
      getDocs(collection(db, 'users', userId, 'activities')),
    );
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ActivityItem, 'id'>) }));
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 20);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ---------- Vision Boards ----------
export async function listBoards(userId: string): Promise<VisionBoard[]> {
  const path = `users/${userId}/boards`;
  try {
    const snap = await withTransientRetry(() => getDocs(collection(db, 'users', userId, 'boards')));
    const boards = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VisionBoard, 'id'>) }));
    return boards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 50);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getBoard(userId: string, boardId: string): Promise<VisionBoard | null> {
  const path = `users/${userId}/boards/${boardId}`;
  try {
    const snap = await withTransientRetry(() => getDoc(doc(db, 'users', userId, 'boards', boardId)));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<VisionBoard, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function createBoard(
  userId: string,
  input: Omit<VisionBoard, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<VisionBoard> {
  const id = createId('brd');
  const path = `users/${userId}/boards/${id}`;
  const now = new Date().toISOString();
  const cleanElements = sanitizeElements(input.elements);
  const board: VisionBoard = {
    id,
    userId,
    title: clampStr(input.title || 'Untitled Board', FIELD_LIMITS.boardTitle),
    description: clampStr(input.description, FIELD_LIMITS.boardDescription),
    templateId: clampStr(input.templateId || 'blank', 80),
    background: clampStr(input.background || '#FFF9F0', 120),
    texture: input.texture ?? 'dots',
    coverImage: isSafeMediaUrl(input.coverImage) ? clampStr(input.coverImage, 500) : '',
    isPublic: false,
    elements: cleanElements,
    createdAt: now,
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, 'users', userId, 'boards', id), board);
    await logActivity(userId, 'board_created', `Created vision board "${board.title}"`);
    return board;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveBoard(userId: string, boardId: string, patch: Partial<VisionBoard>): Promise<void> {
  const path = `users/${userId}/boards/${boardId}`;
  const now = new Date().toISOString();
  try {
    const payload: Record<string, unknown> = { updatedAt: now };
    if (patch.title !== undefined) payload.title = clampStr(patch.title || 'Untitled Board', FIELD_LIMITS.boardTitle);
    if (patch.description !== undefined) payload.description = clampStr(patch.description, FIELD_LIMITS.boardDescription);
    if (patch.background !== undefined) payload.background = clampStr(patch.background, 120);
    if (patch.texture !== undefined) payload.texture = patch.texture;
    if (patch.coverImage !== undefined) {
      payload.coverImage = isSafeMediaUrl(patch.coverImage) ? clampStr(patch.coverImage, 500) : '';
    }
    if (patch.isPublic !== undefined) payload.isPublic = Boolean(patch.isPublic);
    if (patch.elements !== undefined) payload.elements = sanitizeElements(patch.elements);
    await updateDoc(doc(db, 'users', userId, 'boards', boardId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteBoardDoc(userId: string, boardId: string): Promise<void> {
  const path = `users/${userId}/boards/${boardId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'boards', boardId));
    // Also remove public snapshot if it existed
    try {
      await deleteDoc(doc(db, 'publicBoards', boardId));
    } catch {
      // Ignore if not published
    }
    await logActivity(userId, 'board_deleted', 'Deleted a vision board');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncPublicBoard(
  userId: string,
  board: VisionBoard,
  makePublic: boolean,
  resolvedAssets?: Record<string, string>,
): Promise<void> {
  const pubRef = doc(db, 'publicBoards', board.id);
  try {
    if (!makePublic) {
      await deleteDoc(pubRef);
      await saveBoard(userId, board.id, { isPublic: false });
      return;
    }
    // Strip private assetIds from public snapshot so non-owners never see missing images
    const publicElements = sanitizeElements(board.elements).map((el) => {
      if (el.type === 'image' && el.assetId && resolvedAssets?.[el.assetId]) {
        const rest = { ...el };
        delete rest.assetId;
        rest.content = '';
        return rest;
      }
      return el;
    });
    const snapshot: PublicBoardSnapshot = {
      id: board.id,
      ownerUid: userId,
      title: clampStr(board.title, FIELD_LIMITS.boardTitle),
      description: clampStr(board.description, FIELD_LIMITS.boardDescription),
      background: clampStr(board.background, 120),
      texture: board.texture ?? 'dots',
      elements: publicElements,
      updatedAt: new Date().toISOString(),
    };
    await setDoc(pubRef, snapshot);
    await saveBoard(userId, board.id, { isPublic: true });
    await logActivity(userId, 'board_shared', `Published share link for "${board.title}"`);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicBoards/${board.id}`);
  }
}

export async function getPublicBoard(boardId: string): Promise<PublicBoardSnapshot | null> {
  const path = `publicBoards/${boardId}`;
  try {
    const snap = await withTransientRetry(() => getDoc(doc(db, 'publicBoards', boardId)));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<PublicBoardSnapshot, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

// ---------- Uploaded Compressed Image Assets ----------
export async function compressImageFile(file: File): Promise<{ mimeType: 'image/jpeg' | 'image/webp'; dataUrl: string; name: string }> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Please upload a JPG, PNG, or WebP image.');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('Image must be smaller than 8 MB.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 680;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        let quality = 0.78;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > 240000 && quality > 0.35) {
          quality -= 0.1;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }
        if (dataUrl.length > FIELD_LIMITS.assetDataUrl) {
          reject(new Error('Image is too complex to store compactly. Try a smaller image or an image URL.'));
          return;
        }
        resolve({
          mimeType: 'image/jpeg',
          dataUrl,
          name: clampStr(file.name.replace(/\.[^.]+$/, ''), 100) || 'Uploaded Image',
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadBoardAsset(userId: string, file: File): Promise<BoardAsset> {
  const compressed = await compressImageFile(file);
  const id = createId('img');
  const path = `users/${userId}/assets/${id}`;
  const asset: BoardAsset = {
    id,
    userId,
    name: compressed.name,
    mimeType: compressed.mimeType,
    dataUrl: compressed.dataUrl,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'users', userId, 'assets', id), asset);
    return asset;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listBoardAssets(userId: string): Promise<BoardAsset[]> {
  const path = `users/${userId}/assets`;
  try {
    const snap = await withTransientRetry(() => getDocs(collection(db, 'users', userId, 'assets')));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BoardAsset, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ---------- Goals ----------
export async function listGoals(userId: string): Promise<Goal[]> {
  const path = `users/${userId}/goals`;
  try {
    const snap = await withTransientRetry(() => getDocs(collection(db, 'users', userId, 'goals')));
    const goals = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Goal, 'id'>) }));
    return goals.sort((a, b) => a.deadline.localeCompare(b.deadline)).slice(0, 150);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createGoal(
  userId: string,
  input: Omit<Goal, 'id' | 'userId' | 'createdAt' | 'updatedAt'>,
): Promise<Goal> {
  const id = createId('goal');
  const path = `users/${userId}/goals/${id}`;
  const now = new Date().toISOString();
  const goal: Goal = {
    id,
    userId,
    boardId: clampStr(input.boardId, 128),
    title: clampStr(input.title, FIELD_LIMITS.goalTitle),
    description: clampStr(input.description, FIELD_LIMITS.goalDescription),
    category: input.category,
    imageUrl: isSafeMediaUrl(input.imageUrl) ? clampStr(input.imageUrl, 600) : '',
    priority: input.priority,
    status: input.status,
    progress: Math.max(0, Math.min(100, Math.round(input.progress))),
    startDate: input.startDate,
    deadline: input.deadline,
    notes: clampStr(input.notes, FIELD_LIMITS.goalNotes),
    milestones: (input.milestones ?? []).slice(0, FIELD_LIMITS.maxMilestones).map((m) => ({
      id: m.id || createId('ms'),
      title: clampStr(m.title, 120),
      deadline: m.deadline || input.deadline,
      isCompleted: Boolean(m.isCompleted),
    })),
    createdAt: now,
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, 'users', userId, 'goals', id), goal);
    await logActivity(userId, 'goal_created', `Added goal "${goal.title}"`);
    return goal;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateGoalDoc(userId: string, goalId: string, patch: Partial<Goal>): Promise<void> {
  const path = `users/${userId}/goals/${goalId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: new Date().toISOString() };
    if (patch.boardId !== undefined) payload.boardId = clampStr(patch.boardId, 128);
    if (patch.title !== undefined) payload.title = clampStr(patch.title, FIELD_LIMITS.goalTitle);
    if (patch.description !== undefined) payload.description = clampStr(patch.description, FIELD_LIMITS.goalDescription);
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.imageUrl !== undefined) {
      payload.imageUrl = isSafeMediaUrl(patch.imageUrl) ? clampStr(patch.imageUrl, 600) : '';
    }
    if (patch.priority !== undefined) payload.priority = patch.priority;
    if (patch.status !== undefined) payload.status = patch.status;
    if (patch.progress !== undefined) payload.progress = Math.max(0, Math.min(100, Math.round(patch.progress)));
    if (patch.startDate !== undefined) payload.startDate = patch.startDate;
    if (patch.deadline !== undefined) payload.deadline = patch.deadline;
    if (patch.notes !== undefined) payload.notes = clampStr(patch.notes, FIELD_LIMITS.goalNotes);
    if (patch.milestones !== undefined) {
      payload.milestones = patch.milestones.slice(0, FIELD_LIMITS.maxMilestones).map((m) => ({
        id: m.id || createId('ms'),
        title: clampStr(m.title, 120),
        deadline: m.deadline,
        isCompleted: Boolean(m.isCompleted),
      }));
    }
    await updateDoc(doc(db, 'users', userId, 'goals', goalId), payload);
    if (patch.status === 'completed') {
      await logActivity(userId, 'goal_completed', `Completed goal "${patch.title ?? ''}"`);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteGoalDoc(userId: string, goalId: string): Promise<void> {
  const path = `users/${userId}/goals/${goalId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'goals', goalId));
    await logActivity(userId, 'goal_deleted', 'Removed a goal');
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Reminders ----------
export async function listReminders(userId: string): Promise<Reminder[]> {
  const path = `users/${userId}/reminders`;
  try {
    const snap = await withTransientRetry(() => getDocs(collection(db, 'users', userId, 'reminders')));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Reminder, 'id'>) }));
    return list.sort((a, b) => `${a.reminderDate} ${a.reminderTime}`.localeCompare(`${b.reminderDate} ${b.reminderTime}`));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createReminder(
  userId: string,
  input: Omit<Reminder, 'id' | 'userId' | 'lastTriggeredKey' | 'createdAt' | 'updatedAt'>,
): Promise<Reminder> {
  const id = createId('rem');
  const path = `users/${userId}/reminders/${id}`;
  const now = new Date().toISOString();
  const rem: Reminder = {
    id,
    userId,
    goalId: clampStr(input.goalId, 128),
    title: clampStr(input.title, FIELD_LIMITS.reminderTitle),
    message: clampStr(input.message, FIELD_LIMITS.reminderMessage),
    reminderDate: input.reminderDate,
    reminderTime: input.reminderTime,
    frequency: input.frequency,
    notificationType: input.notificationType,
    isActive: Boolean(input.isActive),
    lastTriggeredKey: '',
    createdAt: now,
    updatedAt: now,
  };
  try {
    await setDoc(doc(db, 'users', userId, 'reminders', id), rem);
    await logActivity(userId, 'reminder_created', `Scheduled reminder "${rem.title}"`);
    return rem;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateReminderDoc(userId: string, remId: string, patch: Partial<Reminder>): Promise<void> {
  const path = `users/${userId}/reminders/${remId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'reminders', remId), {
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteReminderDoc(userId: string, remId: string): Promise<void> {
  const path = `users/${userId}/reminders/${remId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'reminders', remId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Notifications ----------
export async function listNotifications(userId: string): Promise<AppNotification[]> {
  const path = `users/${userId}/notifications`;
  try {
    const snap = await withTransientRetry(() => getDocs(collection(db, 'users', userId, 'notifications')));
    const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AppNotification, 'id'>) }));
    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 60);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createNotification(
  userId: string,
  input: Omit<AppNotification, 'id' | 'userId' | 'createdAt'>,
): Promise<AppNotification> {
  const id = createId('ntf');
  const path = `users/${userId}/notifications/${id}`;
  const item: AppNotification = {
    id,
    userId,
    title: clampStr(input.title, 140),
    message: clampStr(input.message, 500),
    type: input.type,
    isRead: Boolean(input.isRead),
    relatedId: clampStr(input.relatedId, 128),
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'users', userId, 'notifications', id), item);
    return item;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(userId: string, notifId: string): Promise<void> {
  const path = `users/${userId}/notifications/${notifId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'notifications', notifId), { isRead: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteNotificationDoc(userId: string, notifId: string): Promise<void> {
  const path = `users/${userId}/notifications/${notifId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'notifications', notifId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Quotes & Check-ins ----------
export async function listQuotes(userId: string): Promise<QuoteItem[]> {
  const path = `users/${userId}/quotes`;
  try {
    const snap = await withTransientRetry(() => getDocs(collection(db, 'users', userId, 'quotes')));
    const items = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<QuoteItem, 'id'>) }));
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 100);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createQuote(
  userId: string,
  input: Omit<QuoteItem, 'id' | 'userId' | 'createdAt'>,
): Promise<QuoteItem> {
  const id = createId('qt');
  const path = `users/${userId}/quotes/${id}`;
  const item: QuoteItem = {
    id,
    userId,
    text: clampStr(input.text, FIELD_LIMITS.quoteText),
    author: clampStr(input.author, FIELD_LIMITS.quoteAuthor),
    kind: input.kind,
    isFavorite: Boolean(input.isFavorite),
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'users', userId, 'quotes', id), item);
    return item;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleQuoteFavorite(userId: string, quoteId: string, isFavorite: boolean): Promise<void> {
  const path = `users/${userId}/quotes/${quoteId}`;
  try {
    await updateDoc(doc(db, 'users', userId, 'quotes', quoteId), { isFavorite });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteQuoteDoc(userId: string, quoteId: string): Promise<void> {
  const path = `users/${userId}/quotes/${quoteId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'quotes', quoteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Keep unused imports clean for tree shaking
export { limit, orderBy };
