import { Controller, Post, Get, Body, Param, Query, Request, UseGuards } from '@nestjs/common';
import { CoursesService, CourseFilter } from './courses.service';
import { CreateCourseDto } from './dto/create-course.dto';
import { CreateSectionDto } from './dto/create-section.dto';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';

@Controller()
export class CoursesController {
  constructor(private readonly coursesService: CoursesService) {}

  // ---------------- ADMIN ENDPOINTS ----------------
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('admin/courses')
  async createCourse(@Body() dto: CreateCourseDto) {
    return this.coursesService.createCourse(dto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('admin/sections')
  async createSection(@Body() dto: CreateSectionDto) {
    return this.coursesService.createSection(dto);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('admin/sections/:id/preload')
  async preloadSectionSeats(@Param('id') id: string) {
    return this.coursesService.preloadSectionSeats(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('admin/sections/:id/reconcile')
  async reconcileSectionSeats(@Param('id') id: string) {
    return this.coursesService.reconcileSectionSeats(id);
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Post('admin/sections/reconcile-all')
  async reconcileAllSections() {
    return this.coursesService.reconcileAllSections();
  }

  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @Get('admin/stats')
  async getAdminStats() {
    return this.coursesService.getAdminStats();
  }

  // ---------------- STUDENT / PUBLIC ENDPOINTS ----------------
  @UseGuards(JwtAuthGuard)
  @Get('courses')
  async getAllCourses() {
    return this.coursesService.getAllCourses();
  }

  @UseGuards(JwtAuthGuard)
  @Get('courses/search')
  async searchCourses(
    @Request() req: any,
    @Query('q') q?: string,
    @Query('filter') filter?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.coursesService.searchCourses(req.user.id, {
      q: String(q ?? '').trim().slice(0, 100),
      filter: (['available', 'noclash'].includes(filter ?? '') ? filter : 'all') as CourseFilter,
      page: Math.max(1, Number(page) || 1),
      limit: Math.min(500, Math.max(1, Number(limit) || 20)),
    });
  }

  @UseGuards(JwtAuthGuard)
  @Get('courses/:id/sections')
  async getCourseSections(@Param('id') id: string) {
    return this.coursesService.getCourseSections(id);
  }

  @UseGuards(JwtAuthGuard)
  @Get('courses/sections/:id/seats')
  async getSectionRemainingSeats(@Param('id') id: string) {
    return this.coursesService.getSectionRemainingSeats(id);
  }
}
