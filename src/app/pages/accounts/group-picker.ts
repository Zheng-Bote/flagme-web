import { Component, input, model } from '@angular/core';
import type { Group } from '../../accounts/accounts.service';

/** Mehrfachauswahl von Gruppen. */
@Component({
  selector: 'app-group-picker',
  template: `
    <fieldset class="flex flex-col gap-2">
      <legend class="mb-2 text-sm font-medium">Gruppen</legend>
      @for (group of groups(); track group.id) {
        <label class="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            class="size-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            [checked]="selected().includes(group.id)"
            (change)="toggle(group.id)"
          />
          {{ group.name }}
        </label>
      } @empty {
        <p class="text-sm text-muted-foreground">Es gibt noch keine Gruppen.</p>
      }
    </fieldset>
  `,
})
export class GroupPicker {
  readonly groups = input.required<readonly Group[]>();
  readonly selected = model.required<readonly string[]>();

  protected toggle(id: string): void {
    this.selected.update((ids) =>
      ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id],
    );
  }
}
