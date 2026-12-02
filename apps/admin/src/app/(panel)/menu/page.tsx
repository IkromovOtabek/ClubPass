'use client';

import { useState } from 'react';
import { Pencil, Plus, UtensilsCrossed } from 'lucide-react';
import { useClub } from '@/lib/club';
import { formatSum, sumInputToTiyin, tiyinToSumInput } from '@/lib/money';
import { useClubMutation, useMenu } from '@/lib/queries';
import type { MenuCategory, MenuItem } from '@/lib/types';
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
            <Button variant="outline" onClick={() => setCategory('new')}>
              <Plus className="h-4 w-4" />
              {t('menu.addCategory')}
            </Button>
          )
        }
      />
      {menu.isPending && <Spinner />}
      {menu.isError && <ErrorBox error={menu.error} onRetry={() => void menu.refetch()} />}
      {menu.data?.length === 0 && <Empty>{t('common.empty')}</Empty>}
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
                      variant="ghost"
                      aria-label={t('menu.editCategory')}
                      onClick={() => setCategory(c)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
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
                    <img src={i.photoUrl} alt="" className="h-9 w-9 rounded object-cover" />
                  )}
                  <span className="flex-1 font-medium">{i.name}</span>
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
                      variant="ghost"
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
    </>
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
  const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  const tiyin = sumInputToTiyin(price);
  const valid = name.trim().length > 0 && !!tiyin && tiyin !== '0';
  const save = useClubMutation<void>(
    () => ({
      path: item ? `/menu/items/${item.id}` : '/menu/items',
      method: item ? 'PATCH' : 'POST',
      body: {
        categoryId,
        name: name.trim(),
        price: tiyin,
        photoUrl: photoUrl.trim() || null,
        sortOrder: Number(sortOrder) || 0,
      },
    }),
    { invalidate: ['menu'], success: t('common.saved'), onSuccess: onClose },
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
          <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>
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
        <Field label={t('menu.photo')}>
          <Input type="url" value={photoUrl} onChange={(e) => setPhotoUrl(e.target.value)} />
        </Field>
        <Field label={t('common.order')}>
          <Input
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
      </div>
    </Dialog>
  );
}
