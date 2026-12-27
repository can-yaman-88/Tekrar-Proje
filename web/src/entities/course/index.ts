export { courseRepository, type CourseDetail, type CourseDraft, type CourseTerm, type CourseWithStats } from './data/course.repository';
export { toCourseRef, type CourseRefRow } from './data/course.mapper';
export { courseLabel, type CourseRef } from './domain/course';
export { courseAccent, courseHex } from './model/course.accent';
export {
  courseKeys,
  courseMutationKeys,
  useCourse,
  useCourses,
  useCourseTerms,
  useCreateCourse,
  useDeleteCourse,
  useSetCourseArchived,
  useSetGeneralStudy,
  useSetTermStart,
  useUpdateCourse,
} from './model/course.queries';

