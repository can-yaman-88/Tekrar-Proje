import { describe, expect, it } from 'vitest';
import {
  dateOfChoice,
  dayChoiceOf,
  emptyMasTaskForm,
  toMasTaskChanges,
  toNewMasTask,
  validateMasTaskForm,
  withMilestone,
  withProject,
} from './mas-task-form';

const TODAY = '2026-10-23';

describe('MAS görev formu', () => {
  it('proje seçilince "çalışma süresinden düşer" projeye uyar, öğrenci dokunana kadar', () => {
    const empty = emptyMasTaskForm(TODAY);
    expect(empty.consumesCapacity).toBe(false);
    const project = withProject(empty, 'p-1');
    expect(project.consumesCapacity).toBe(true);
    const touched = withProject({ ...project, consumesCapacity: false, capacityTouched: true }, null);
    expect(touched.consumesCapacity).toBe(false);
    const flipped = withProject({ ...empty, consumesCapacity: true, capacityTouched: true }, null);
    expect(flipped.consumesCapacity).toBe(true);
  });

  it('ad zorunlu, son gün planlanan günden önce olamaz', () => {
    expect(validateMasTaskForm({ ...emptyMasTaskForm(TODAY), title: '  ' })).toBe('Göreve bir ad ver.');
    expect(validateMasTaskForm({ ...emptyMasTaskForm(TODAY), title: 'x', dueDate: '2026-10-20' })).toMatch(/Son gün/);
    expect(validateMasTaskForm({ ...emptyMasTaskForm(TODAY), title: 'Logo' })).toBeNull();
  });

  it('dakika 5–480 arasına kırpılır, boş not hiç yazılmaz', () => {
    const task = toNewMasTask({ ...emptyMasTaskForm(TODAY, 'p-1'), title: '  Logo  ', minutes: 999, note: '  ' }, 'id-1');
    expect(task).toEqual({
      id: 'id-1',
      projectId: 'p-1',
      title: 'Logo',
      note: null,
      scheduledDate: TODAY,
      dueDate: null,
      estimatedMinutes: 480,
      consumesCapacity: true,
      milestoneId: null,
      pageId: null,
      startTime: null,
      priority: 0,
      checklist: [],
    });
    expect('id' in toMasTaskChanges({ ...emptyMasTaskForm(TODAY), title: 'x' })).toBe(false);
  });

  it('saat yalnız bir günle olur; adımların boşları düşer', () => {
    const base = { ...emptyMasTaskForm(TODAY), title: 'Market', startTime: '18.30', checklist: [{ id: 'a', text: ' Süt ', done: false }, { id: 'b', text: ' ', done: false }] };
    expect(validateMasTaskForm(base)).toBeNull();
    expect(toNewMasTask(base, 'id-2')).toMatchObject({ startTime: '18:30', checklist: [{ id: 'a', text: 'Süt', done: false }] });
    expect(validateMasTaskForm({ ...base, startTime: '27:00' })).toMatch(/Saat/);
    expect(validateMasTaskForm({ ...base, scheduledDate: null })).toMatch(/gün seç/);
    expect(emptyMasTaskForm(TODAY, null, { startTime: '09:00' }).startTime).toBe('09:00');
  });

  it('sayfadan eklenen görev o sayfada başlar; başka projeye geçince sayfasından ayrılır', () => {
    const onPage = emptyMasTaskForm(TODAY, null, { projectId: 'p-1', pageId: 'sayfa-1', scheduledDate: null });
    expect(onPage).toMatchObject({ projectId: 'p-1', pageId: 'sayfa-1', scheduledDate: null, consumesCapacity: true });
    expect(withProject(onPage, 'p-1').pageId).toBe('sayfa-1');
    expect(withProject(onPage, 'p-2').pageId).toBeNull();
    expect(toNewMasTask({ ...onPage, title: 'Bölüm 3' }, 'id-2').pageId).toBe('sayfa-1');
  });

  it('haftalık hedef seçilince görev o haftaya hizmet eder: proje hedeften gelir, derin iş olur', () => {
    const picked = withMilestone(emptyMasTaskForm(TODAY), { id: 'w-2', projectId: 'p-1' });
    expect(picked).toMatchObject({ milestoneId: 'w-2', projectId: 'p-1', consumesCapacity: true });
    // A project already chosen stays; a switch already flipped stays.
    const own = withMilestone({ ...emptyMasTaskForm(TODAY, 'p-9'), consumesCapacity: false, capacityTouched: true }, { id: 'w-2', projectId: 'p-1' });
    expect(own).toMatchObject({ milestoneId: 'w-2', projectId: 'p-9', consumesCapacity: false });
    expect(withMilestone(picked, null).milestoneId).toBeNull();
    // Added from a milestone card: its day, its week, its project.
    expect(emptyMasTaskForm(TODAY, null, { scheduledDate: '2026-11-10', milestoneId: 'w-2', projectId: 'p-1' })).toMatchObject({
      scheduledDate: '2026-11-10',
      milestoneId: 'w-2',
      projectId: 'p-1',
      consumesCapacity: true,
    });
  });

  it('gün seçimi', () => {
    expect(dayChoiceOf(TODAY, TODAY)).toBe('today');
    expect(dayChoiceOf('2026-10-24', TODAY)).toBe('tomorrow');
    expect(dayChoiceOf(null, TODAY)).toBe('none');
    expect(dayChoiceOf('2026-10-30', TODAY)).toBe('other');
    expect(dateOfChoice('tomorrow', TODAY)).toBe('2026-10-24');
    expect(dateOfChoice('none', TODAY)).toBeNull();
  });
});
