import {
  Component,
  type ElementRef,
  type OnInit,
  afterNextRender,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import type {
  Account,
  AccountChange,
  AccountStatus,
  Group,
  Role,
} from '../../accounts/accounts.service';
import { GroupPicker } from './group-picker';
import {
  FIELD,
  PRIMARY_BUTTON,
  ROLES,
  ROLE_LABELS,
  SECONDARY_BUTTON,
  STATUSES,
  STATUS_LABELS,
} from './labels';

/** Ändert Rolle, Status und Gruppen eines Kontos. Meldet nur, was wirklich anders ist. */
@Component({
  selector: 'app-account-editor',
  imports: [GroupPicker, ReactiveFormsModule],
  templateUrl: './account-editor.html',
})
export class AccountEditor implements OnInit {
  readonly account = input.required<Account>();
  readonly groups = input.required<readonly Group[]>();
  /** Eigene Rolle und eigenen Status ändert niemand. */
  readonly own = input.required<boolean>();
  readonly busy = input.required<boolean>();
  readonly error = input<string | null>(null);
  readonly saved = output<AccountChange>();
  readonly cancelled = output();

  protected readonly roles = ROLES;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly statuses = STATUSES;
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly field = FIELD;
  protected readonly primaryButton = PRIMARY_BUTTON;
  protected readonly secondaryButton = SECONDARY_BUTTON;

  protected readonly form = new FormGroup({
    role: new FormControl<Role>('viewer', { nonNullable: true }),
    status: new FormControl<AccountStatus>('active', { nonNullable: true }),
  });
  protected readonly groupIds = linkedSignal<readonly string[]>(() => this.account().groupIds);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  constructor() {
    afterNextRender(() => this.heading().nativeElement.focus());
  }

  ngOnInit(): void {
    const { role, status } = this.account();
    this.form.setValue({ role, status });
    if (this.own()) {
      this.form.disable();
    }
  }

  protected save(): void {
    if (this.busy()) {
      return;
    }

    const before = this.account();
    const { role, status } = this.form.getRawValue();
    const groupIds = [...this.groupIds()];
    const change: AccountChange = {};

    if (!this.own() && role !== before.role) {
      change.role = role;
    }
    if (!this.own() && status !== before.status) {
      change.status = status;
    }
    if (
      groupIds.length !== before.groupIds.length ||
      groupIds.some((id) => !before.groupIds.includes(id))
    ) {
      change.groupIds = groupIds;
    }

    if (Object.keys(change).length === 0) {
      this.cancelled.emit();
    } else {
      this.saved.emit(change);
    }
  }
}
