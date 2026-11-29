export type UserRole = 'candidate' | 'employer' | 'admin';

export interface PublicJob {
  id: string;
  title: string;
  company: string;
  city: string;
  role: string;
  rank: string;
  experience: string;
  nature: 'دائمة' | 'موسمية';
  gender: 'للجميع' | 'رجال' | 'نساء';
  degree: 'ثانوي' | 'دبلوم' | 'بكالوريوس' | 'ماجستير';
  salary: number | null;
  vacancies: number;
  age: number;
  tag: string;
}
