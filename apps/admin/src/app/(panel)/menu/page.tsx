'use client';

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Image as ImageIcon,
  PackagePlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
  UtensilsCrossed,
} from 'lucide-react';
import { api } from '@/lib/api';
import { assetSrc } from '@/lib/assets';
import { clubKey, useClub } from '@/lib/club';
import { formatDateTime } from '@/lib/money';
import { cn } from '@/lib/cn';
import { formatSum, sumInputToTiyin, tiyinToSumInput } from '@/lib/money';
import { useClubMutation, useMenu } from '@/lib/queries';
import type { MenuCategory, MenuItem, StockMovement } from '@/lib/types';
import { t } from '@/i18n';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  Empty,
  ErrorBox,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Switch,
} from '@/components/ui';

export default function MenuPage() {
  const { isManager } = useClub();
  const menu = useMenu();
  const [category, setCategory] = useState<MenuCategory | 'new' | null>(null);
  const [item, setItem] = useState<{ item: MenuItem | null; categoryId: string } | null>(null);
  const [stockFor, setStockFor] = useState<MenuItem | null>(null);
  const allItems = (menu.data ?? []).flatMap((c) => c.items);
  // Tugagan yoki "kam qoldi" chegarasidagi faol mahsulotlar
  const low = allItems.filter(
    (i) =>
      i.isActive &&
      i.stock !== null &&
      (i.stock === 0 || (i.lowStockAt !== null && i.stock <= i.lowStockAt)),
  );
  const toggleItem = useClubMutation<MenuItem>(
    (i) => ({ path: `/menu/items/${i.id}`, method: 'PATCH', body: { isActive: !i.isActive } }),
    { invalidate: ['menu'] },
  );

  return (
    <>
      <PageHeader
        title={t('menu.title')}
        icon={UtensilsCrossed}
        actions={
          isManager && (
            <Button variant="emerald" onClick={() => setCategory('new')}>
              <Plus className="h-4 w-4" />
              {t('menu.addCategory')}
            </Button>
          )
        }
      />
      {menu.isPending && <Spinner />}
      {menu.isError && <ErrorBox error={menu.error} onRetry={() => void menu.refetch()} />}
      {menu.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
      {low.length > 0 && (
        <div className="border-warning/30 bg-warning/10 text-warning-foreground mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-4 py-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="font-semibold">{t('menu.lowStock')}:</span>
          {low.map((i) => (
            <button
              key={i.id}
              type="button"
              className="underline-offset-2 hover:underline"
              onClick={() => setStockFor(i)}
            >
              {i.name} ({i.stock})
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {menu.data?.map((c) => (
          <Card key={c.id} className={c.isActive ? '' : 'opacity-70'}>
            <CardHeader
              title={
                <span className="flex items-center gap-2">
                  {c.name}
                  {!c.isActive && <Badge>{t('common.inactive')}</Badge>}
                </span>
              }
              action={
                isManager && (
                  <div className="flex gap-1">
                    <Button
                      size="icon"
                      variant="blue"
                      aria-label={t('menu.editCategory')}
                      onClick={() => setCategory(c)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="emerald"
                      onClick={() => setItem({ item: null, categoryId: c.id })}
                    >
                      <Plus className="h-4 w-4" />
                      {t('menu.addItem')}
                    </Button>
                  </div>
                )
              }
            />
            <ul className="divide-border divide-y px-5 pb-3">
              {c.items.length === 0 && (
                <li className="text-muted-foreground py-3 text-sm">{t('menu.noItems')}</li>
              )}
              {c.items.map((i) => (
                <li
                  key={i.id}
                  className={
                    'flex items-center gap-3 py-2 text-sm' + (i.isActive ? '' : ' opacity-60')
                  }
                >
                  {i.photoUrl && (
                    <img
                      src={assetSrc(i.photoUrl)!}
                      alt=""
                      className="h-9 w-9 rounded object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium">
                      <span className="break-words">{i.name}</span>
                      {i.components.length > 0 && <Badge tone="blue">{t('menu.combo')}</Badge>}
                    </div>
                    {i.components.length > 0 && (
                      <div className="text-muted-foreground truncate text-xs">
                        {i.components
                          .map((c) => (c.qty > 1 ? c.qty + '× ' : '') + c.item.name)
                          .join(' + ')}
                      </div>
                    )}
                  </div>
                  {i.stock !== null && (
                    <button
                      type="button"
                      onClick={() => setStockFor(i)}
                      title={t('menu.stockTitle')}
                      className={cn(
                        'tabular rounded-md px-2 py-0.5 text-xs font-semibold',
                        i.stock === 0
                          ? 'bg-danger/12 text-danger'
                          : i.lowStockAt !== null && i.stock <= i.lowStockAt
                            ? 'bg-warning/15 text-warning-foreground'
                            : 'bg-muted text-muted-foreground',
                      )}
                    >
                      {t('menu.pcs', { n: i.stock })}
                    </button>
                  )}
                  <span className="tabular">{formatSum(i.price)}</span>
                  <Switch
                    checked={i.isActive}
                    disabled={!isManager || toggleItem.isPending}
                    onChange={() => toggleItem.mutate(i)}
                    label={t('common.active')}
                  />
                  {isManager && (
                    <Button
                      size="icon"
                      variant="blue"
                      aria-label={t('menu.editItem')}
                      onClick={() => setItem({ item: i, categoryId: c.id })}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      {category && (
        <CategoryDialog
          category={category === 'new' ? null : category}
          onClose={() => setCategory(null)}
        />
      )}
      {item && menu.data && (
        <ItemDialog
          item={item.item}
          categoryId={item.categoryId}
          categories={menu.data}
          onClose={() => setItem(null)}
        />
      )}
      {stockFor && <StockDialog item={stockFor} onClose={() => setStockFor(null)} />}
    </>
  );
}

/** Kirim (har qanday xodim) yoki tuzatish (egasi/administrator) + harakatlar jurnali */
function StockDialog({ item, onClose }: { item: MenuItem; onClose: () => void }) {
  const { club, base, isManager } = useClub();
  const [reason, setReason] = useState<'RECEIPT' | 'ADJUST'>('RECEIPT');
  const [qty, setQty] = useState('');
  const [note, setNote] = useState('');
  const n = Number(qty);
  const valid =
    /^-?\d{1,6}$/.test(qty) &&
    n !== 0 &&
    (reason === 'ADJUST' || n > 0) &&
    // Tuzatish — sabab majburiy (audit'ga tushadi)
    (reason !== 'ADJUST' || note.trim().length >= 3);
  const moves = useQuery({
    queryKey: clubKey(club.id, 'stockMoves', item.id),
    queryFn: () =>
      api<StockMovement[]>(base + '/menu/stock-movements', {
        query: { itemId: item.id, limit: 20 },
      }),
    enabled: isManager,
  });
  const save = useClubMutation<void, { stock: number }>(
    () => ({
      path: `/menu/items/${item.id}/stock`,
      body: { delta: n, reason, ...(note.trim() && { note: note.trim() }) },
    }),
    {
      invalidate: ['menu', 'stockMoves'],
      success: (r) => t('menu.stockSaved', { n: r.stock }),
      onSuccess: onClose,
    },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={t('menu.stockDialog', { name: item.name, n: item.stock ?? 0 })}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={!valid}
            loading={save.isPending}
            onClick={() => save.mutate()}
            variant="emerald"
          >
            <PackagePlus className="h-4 w-4" />
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {isManager && (
          <div className="border-border grid grid-cols-2 gap-1 rounded-xl border p-1">
            {(['RECEIPT', 'ADJUST'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className={cn(
                  'rounded-lg py-1.5 text-sm font-semibold',
                  reason === r ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                )}
              >
                {t(`menu.reason.${r}`)}
              </button>
            ))}
          </div>
        )}
        <Field
          label={reason === 'RECEIPT' ? t('menu.receiptQty') : t('menu.adjustQty')}
          hint={reason === 'ADJUST' ? t('menu.adjustHint') : undefined}
        >
          <Input
            inputMode="numeric"
            autoFocus
            value={qty}
            onChange={(e) =>
              setQty(e.target.value.replace(reason === 'ADJUST' ? /[^\d-]/g : /\D/g, ''))
            }
          />
        </Field>
        <Field
          label={reason === 'ADJUST' ? t('common.reason') : t('menu.stockNote')}
          hint={reason === 'ADJUST' ? t('common.reasonHint') : undefined}
        >
          <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {isManager && (moves.data?.length ?? 0) > 0 && (
          <div>
            <div className="text-muted-foreground mb-1 text-xs font-semibold uppercase">
              {t('menu.history')}
            </div>
            <ul className="divide-border max-h-48 divide-y overflow-y-auto text-xs">
              {moves.data!.map((m) => (
                <li key={m.id} className="flex items-center gap-2 py-1.5">
                  <span className="text-muted-foreground w-20 shrink-0">
                    {formatDateTime(m.createdAt)}
                  </span>
                  <span className="flex-1 truncate">
                    {t(`menu.reason.${m.reason}`)}
                    {m.note && ' · ' + m.note}
                  </span>
                  <span
                    className={cn(
                      'tabular font-semibold',
                      m.delta < 0 ? 'text-danger' : 'text-success',
                    )}
                  >
                    {m.delta > 0 ? '+' : ''}
                    {m.delta}
                  </span>
                  <span className="tabular text-muted-foreground w-10 text-right">
                    {m.stockAfter}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function CategoryDialog({
  category,
  onClose,
}: {
  category: MenuCategory | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? '');
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? 0));
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const save = useClubMutation<void>(
    () => ({
      path: category ? `/menu/categories/${category.id}` : '/menu/categories',
      method: category ? 'PATCH' : 'POST',
      body: { name: name.trim(), sortOrder: Number(sortOrder) || 0, isActive },
    }),
    { invalidate: ['menu'], success: t('common.saved'), onSuccess: onClose },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={category ? t('menu.editCategory') : t('menu.addCategory')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button disabled={!name.trim()} loading={save.isPending} onClick={() => save.mutate()}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('common.name')}>
          <Input value={name} maxLength={64} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('common.order')}>
          <Input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <div className="flex items-center gap-3 text-sm">
          <Switch checked={isActive} onChange={setIsActive} label={t('common.active')} />
          {t('common.active')}
        </div>
      </div>
    </Dialog>
  );
}

function ItemDialog({
  item,
  categoryId: initialCategory,
  categories,
  onClose,
}: {
  item: MenuItem | null;
  categoryId: string;
  categories: MenuCategory[];
  onClose: () => void;
}) {
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? initialCategory);
  const [name, setName] = useState(item?.name ?? '');
  const [price, setPrice] = useState(tiyinToSumInput(item?.price));
  const [photoUrl, setPhotoUrl] = useState(item?.photoUrl ?? '');
  // Kompyuterdan tanlangan rasm: mahsulot saqlangach yuklanadi (yangi mahsulotda id hali yo'q)
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const filePreview = useMemo(
    () => (photoFile ? URL.createObjectURL(photoFile) : null),
    [photoFile],
  );
  useEffect(
    () => () => {
      if (filePreview) URL.revokeObjectURL(filePreview);
    },
    [filePreview],
  );
  const preview = filePreview ?? assetSrc(photoUrl);
  const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  const [track, setTrack] = useState(item ? item.stock !== null : false);
  const [initial, setInitial] = useState('');
  const [lowAt, setLowAt] = useState(item?.lowStockAt != null ? String(item.lowStockAt) : '');
  const [isCombo, setIsCombo] = useState((item?.components.length ?? 0) > 0);
  const [parts, setParts] = useState<{ itemId: string; qty: number }[]>(
    item?.components.map((c) => ({ itemId: c.itemId, qty: c.qty })) ?? [],
  );
  // Combo tarkibiga faqat oddiy (combo bo'lmagan) mahsulotlar, o'zidan tashqari
  const candidates = categories
    .flatMap((c) => c.items)
    .filter((i) => i.components.length === 0 && i.id !== item?.id);
  const partsOk =
    !isCombo ||
    (parts.length >= 2 &&
      parts.every((p) => p.itemId) &&
      new Set(parts.map((p) => p.itemId)).size === parts.length);
  const tiyin = sumInputToTiyin(price);
  const valid = name.trim().length > 0 && !!tiyin && tiyin !== '0' && partsOk;
  const uploadPhoto = useClubMutation<{ id: string; file: File }, MenuItem>(
    ({ id, file }) => {
      const form = new FormData();
      form.append('file', file);
      return { path: `/menu/items/${id}/photo`, body: form };
    },
    { invalidate: ['menu'], success: t('common.saved'), onSuccess: onClose },
  );
  const save = useClubMutation<void, MenuItem>(
    () => ({
      path: item ? `/menu/items/${item.id}` : '/menu/items',
      method: item ? 'PATCH' : 'POST',
      body: {
        categoryId,
        name: name.trim(),
        price: tiyin,
        photoUrl: photoUrl.trim() || null,
        sortOrder: Number(sortOrder) || 0,
        lowStockAt: lowAt ? Number(lowAt) : null,
        components: isCombo ? parts : null,
        ...(isCombo
          ? {}
          : item
            ? { trackStock: track }
            : { stock: track ? Number(initial) || 0 : null }),
      },
    }),
    {
      invalidate: ['menu'],
      success: photoFile ? undefined : t('common.saved'),
      onSuccess: (saved) => {
        // Mahsulot saqlandi; rasm yuklanmasa ham oyna yopiladi (qayta "Saqlash" dublikat yaratmasin)
        if (photoFile) uploadPhoto.mutate({ id: saved.id, file: photoFile }, { onError: onClose });
        else onClose();
      },
    },
  );
  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? t('menu.editItem') : t('menu.addItem')}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button
            disabled={!valid}
            loading={save.isPending || uploadPhoto.isPending}
            onClick={() => save.mutate()}
          >
            {t('common.save')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label={t('menu.category')}>
          <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('common.name')}>
          <Input value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('menu.priceSum')} error={price && !tiyin ? t('common.invalidSum') : null}>
          <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </Field>
        <Field label={t('menu.photo')} error={photoError}>
          <div className="flex items-center gap-3">
            <div className="border-border bg-muted grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-lg border">
              {preview ? (
                <img src={preview} alt="" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="text-muted-foreground h-6 w-6" />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <label className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg bg-sky-500 px-3 text-sm font-semibold text-white shadow-sm shadow-sky-500/30 hover:bg-sky-600">
                <Upload className="h-4 w-4" />
                {t('menu.choosePhoto')}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    if (f.size > 5 * 1024 * 1024) {
                      setPhotoError(t('menu.photoTooBig'));
                      return;
                    }
                    setPhotoError(null);
                    setPhotoFile(f);
                  }}
                />
              </label>
              {preview && (
                <Button
                  size="sm"
                  variant="red"
                  onClick={() => {
                    setPhotoFile(null);
                    setPhotoUrl('');
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  {t('menu.removePhoto')}
                </Button>
              )}
            </div>
          </div>
          <p className="text-muted-foreground mt-1 text-xs">{t('menu.photoHint')}</p>
        </Field>
        <Field label={t('common.order')}>
          <Input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/\D/g, ''))}
          />
        </Field>

        <div className="border-border flex items-center gap-3 border-t pt-3 text-sm">
          <Switch checked={isCombo} onChange={setIsCombo} label={t('menu.combo')} />
          <span>
            {t('menu.isCombo')}
            <span className="text-muted-foreground block text-xs">{t('menu.comboHint')}</span>
          </span>
        </div>
        {isCombo && (
          <div className="flex flex-col gap-2">
            {parts.map((p, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <Select
                  className="flex-1"
                  value={p.itemId}
                  onChange={(e) =>
                    setParts((ps) =>
                      ps.map((x, j) => (j === idx ? { ...x, itemId: e.target.value } : x)),
                    )
                  }
                >
                  <option value="">{t('menu.pickItem')}</option>
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <Input
                  className="w-16"
                  inputMode="numeric"
                  value={String(p.qty)}
                  onChange={(e) => {
                    const q = Math.min(
                      10,
                      Math.max(1, Number(e.target.value.replace(/\D/g, '')) || 1),
                    );
                    setParts((ps) => ps.map((x, j) => (j === idx ? { ...x, qty: q } : x)));
                  }}
                />
                <Button
                  size="icon"
                  variant="red"
                  aria-label={t('common.delete')}
                  onClick={() => setParts((ps) => ps.filter((_, j) => j !== idx))}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            {parts.length < 10 && (
              <Button
                size="sm"
                variant="emerald"
                className="self-start"
                onClick={() => setParts((ps) => [...ps, { itemId: '', qty: 1 }])}
              >
                <Plus className="h-4 w-4" />
                {t('menu.addPart')}
              </Button>
            )}
            {!partsOk && <p className="text-danger text-xs">{t('menu.comboInvalid')}</p>}
          </div>
        )}

        {!isCombo && (
          <>
            <div className="border-border flex items-center gap-3 border-t pt-3 text-sm">
              <Switch checked={track} onChange={setTrack} label={t('menu.trackStock')} />
              <span>
                {t('menu.trackStock')}
                <span className="text-muted-foreground block text-xs">{t('menu.trackHint')}</span>
              </span>
            </div>
            {track && (
              <div className="grid grid-cols-2 gap-3">
                {!item && (
                  <Field label={t('menu.initialStock')}>
                    <Input
                      inputMode="numeric"
                      value={initial}
                      onChange={(e) => setInitial(e.target.value.replace(/\D/g, ''))}
                    />
                  </Field>
                )}
                <Field label={t('menu.lowStockAt')} hint={t('menu.lowStockHint')}>
                  <Input
                    inputMode="numeric"
                    value={lowAt}
                    onChange={(e) => setLowAt(e.target.value.replace(/\D/g, ''))}
                  />
                </Field>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
